# wheat-api

Backend de [Wheat](https://github.com/tomasbastiani/wheat-app). Hace de intermediario entre la app y Google Maps Platform (Places API) para que la clave de Google nunca viaje dentro de la app.

Node.js + Express.

## Puesta en marcha

```bash
npm install
cp .env.example .env    # y completá GOOGLE_MAPS_API_KEY
npm start               # http://localhost:3000
```

La clave necesita **Places API (New)** y **Places API** habilitadas, y conviene restringirla en Google Cloud por la IP del servidor y por API. Es una clave distinta a la de Maps JavaScript que usa la app.

## Endpoints

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/health` | Chequeo de que el servidor está vivo |
| `POST` | `/places/nearby` | Lugares cercanos. Body: `{ lat, lng, radius? }` (radio en metros, 50–5000) |
| `GET` | `/places/:id` | Ficha completa de un lugar (Place Details) |
| `GET` | `/photo?name=places/…/photos/…&w=400` | Redirige a la foto pública de Google |
| `GET` | `/search-places?query=` | Geocodifica una dirección escrita |
| `GET` | `/privacidad` | Política de privacidad de la app |

Google cobra según los campos pedidos: las listas de campos están al principio de `server.js` (`NEARBY_FIELDS` y `DETAIL_FIELDS`). Agregá un campo solo si la app lo usa.

## Producción

Variables (ver `.env.example`):

| Variable | Para qué |
|---|---|
| `GOOGLE_MAPS_API_KEY` | Clave de Google (obligatoria) |
| `PORT` | Puerto (lo suele poner el hosting) |
| `TRUST_PROXY` | Cantidad de proxies delante del servidor (`1` en Render, Railway o Cloud Run), para que los límites usen la IP real |
| `ALLOWED_ORIGINS` | Orígenes web permitidos por CORS, separados por coma |
| `RATE_LIMIT_PER_MINUTE` / `SEARCH_LIMIT_PER_MINUTE` | Límites de pedidos por IP |

El servidor tiene que estar detrás de **HTTPS**: la versión release de la app no acepta HTTP sin cifrar.

## Seguridad

Si encontrás un problema de seguridad, avisanos en privado desde la pestaña **Security › Report a vulnerability** del repositorio, en lugar de abrir un issue público.

## Licencia

[MIT](LICENSE) © 2026 Tomás Bastiani
