// Backend de Wheat: hace de intermediario con Google Maps Platform para que la
// clave de la API nunca llegue a la app. La clave se lee de .env.
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');

const API_KEY = process.env.GOOGLE_MAPS_API_KEY;
const PORT = Number(process.env.PORT) || 3000;
const PLACES = 'https://places.googleapis.com/v1';

if (!API_KEY) {
  console.error('Falta GOOGLE_MAPS_API_KEY en api/.env (ver .env.example)');
  process.exit(1);
}

// Google cobra según los campos pedidos: pedir solo lo que la app muestra.
// Los atributos de servicio (delivery, mesas afuera…) están en la tarifa más
// alta de Places, pero hacen falta en la lista para poder filtrar.
const NEARBY_FIELDS = [
  'id', 'displayName', 'shortFormattedAddress', 'formattedAddress', 'location',
  'types', 'primaryType', 'primaryTypeDisplayName',
  'rating', 'userRatingCount', 'priceLevel', 'currentOpeningHours', 'photos',
  'dineIn', 'takeout', 'delivery', 'reservable', 'outdoorSeating',
  'goodForChildren', 'allowsDogs', 'servesVegetarianFood',
].map((field) => `places.${field}`);

// Ficha completa: se pide una sola vez, al abrir el detalle de un lugar
const DETAIL_FIELDS = [
  'id', 'displayName', 'shortFormattedAddress', 'formattedAddress', 'location',
  'types', 'primaryType', 'primaryTypeDisplayName',
  'rating', 'userRatingCount', 'priceLevel', 'priceRange',
  'currentOpeningHours', 'regularOpeningHours',
  'nationalPhoneNumber', 'internationalPhoneNumber', 'websiteUri', 'googleMapsUri',
  'photos', 'reviews', 'editorialSummary',
  'dineIn', 'takeout', 'delivery', 'reservable', 'curbsidePickup',
  'outdoorSeating', 'liveMusic', 'goodForChildren', 'menuForChildren', 'goodForGroups',
  'goodForWatchingSports', 'allowsDogs', 'restroom',
  'servesBreakfast', 'servesBrunch', 'servesLunch', 'servesDinner',
  'servesVegetarianFood', 'servesCoffee', 'servesDessert',
  'servesBeer', 'servesWine', 'servesCocktails',
  'accessibilityOptions', 'paymentOptions', 'parkingOptions',
];

const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;
const PHOTO_NAME = /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/;

const app = express();
// Cabeceras de seguridad. CORP en cross-origin: la app (otro origen) carga
// las fotos de /photo como <img>.
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

// En un hosting (Render, Railway, Cloud Run…) la app está detrás de un proxy:
// sin esto todos los pedidos parecen venir de la misma IP y el límite se
// aplicaría a todos juntos. Es la cantidad de proxies delante del servidor.
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
}

// CORS: la app nativa no lo necesita, pero el navegador sí. Si se define
// ALLOWED_ORIGINS (separados por coma) solo esos orígenes pueden llamar.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map((origin) => origin.trim()).filter(Boolean);
app.use(cors(allowedOrigins.length ? { origin: allowedOrigins } : undefined));
app.use(express.json({ limit: '10kb' }));

// Límites por IP para que nadie use el backend para gastar la cuota de Google.
// Una búsqueda hace 5 pedidos a /places/nearby y uno a /photo por resultado.
const limitMessage = { error: 'Demasiadas búsquedas seguidas. Esperá un minuto y probá de nuevo.' };
const generalLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.RATE_LIMIT_PER_MINUTE) || 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: limitMessage,
});
const searchLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.SEARCH_LIMIT_PER_MINUTE) || 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: limitMessage,
});
app.use(['/places', '/photo', '/search-places'], generalLimit);
app.use(['/places/nearby', '/search-places'], searchLimit);

// Páginas públicas (política de privacidad que pide Play Store)
app.get('/privacidad', (req, res) => res.sendFile(path.join(__dirname, 'public', 'privacidad.html')));

/** Llama a Google y devuelve { status, data } sin lanzar por errores HTTP */
async function google(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

/** Reenvía el error de Google con su código, sin exponer la URL (lleva la clave) */
function sendGoogleError(res, status, data) {
  const message = data?.error?.message || data?.error_message || 'Error del servicio de mapas';
  console.error(`Google ${status}: ${message}`);
  res.status(status >= 400 ? status : 502).json({ error: message });
}

const wrap = (handler) => (req, res) =>
  handler(req, res).catch((error) => {
    console.error(error);
    res.status(502).json({ error: 'No se pudo contactar al servicio de mapas' });
  });

app.get('/health', (req, res) => res.json({ ok: true }));

// Geocodificación de una dirección escrita (Places Text Search, API clásica)
app.get('/search-places', wrap(async (req, res) => {
  const query = String(req.query.query || '').trim();
  if (!query || query.length > 300) {
    return res.status(400).json({ error: 'Parámetro "query" inválido' });
  }
  const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(query)}&language=es&key=${API_KEY}`;
  const { status, data } = await google(url);
  res.status(status).json(data);
}));

// Lugares cercanos a un punto (Places API New, Nearby Search)
app.post('/places/nearby', wrap(async (req, res) => {
  const { lat, lng } = req.body || {};
  const radius = Math.min(Math.max(Number(req.body?.radius) || 100, 50), 5000);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ error: 'Coordenadas inválidas' });
  }

  const { status, data } = await google(`${PLACES}/places:searchNearby`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': API_KEY,
      'X-Goog-FieldMask': NEARBY_FIELDS.join(','),
    },
    body: JSON.stringify({
      languageCode: 'es',
      locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } },
    }),
  });
  if (status !== 200) return sendGoogleError(res, status, data);
  res.json(data);
}));

// Ficha completa de un lugar (Places API New, Place Details)
app.get('/places/:id', wrap(async (req, res) => {
  const { id } = req.params;
  if (!PLACE_ID.test(id)) {
    return res.status(400).json({ error: 'Id de lugar inválido' });
  }

  const { status, data } = await google(`${PLACES}/places/${id}?languageCode=es`, {
    headers: {
      'X-Goog-Api-Key': API_KEY,
      'X-Goog-FieldMask': DETAIL_FIELDS.join(','),
    },
  });
  if (status !== 200) return sendGoogleError(res, status, data);
  res.json(data);
}));

// Foto de un lugar: Google devuelve una URL pública temporal (sin la clave) y
// la app la carga directamente desde ahí.
app.get('/photo', wrap(async (req, res) => {
  const name = String(req.query.name || '');
  const width = Math.min(Math.max(Number(req.query.w) || 400, 64), 1600);
  if (!PHOTO_NAME.test(name)) {
    return res.status(400).json({ error: 'Nombre de foto inválido' });
  }

  const { status, data } = await google(
    `${PLACES}/${name}/media?maxWidthPx=${width}&skipHttpRedirect=true&key=${API_KEY}`,
  );
  if (status !== 200 || !data.photoUri) return sendGoogleError(res, status, data);
  res.set('Cache-Control', 'public, max-age=3600');
  res.redirect(302, data.photoUri);
}));

app.listen(PORT, () => console.log(`Backend de Wheat en http://localhost:${PORT}`));
