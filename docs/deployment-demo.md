# Demo container deployment

The root `Dockerfile` builds the simulator portal and `mes-api` release binary.
It uses `MES_PUBLIC_DEMO=1`, binds to `0.0.0.0:${PORT:-80}`, and exposes
`GET /api/v1/health`.

Required runtime settings:

- `MES_PUBLIC_DEMO=1` — public container mode; this does not grant any core
  database permission.
- `MES_PUBLIC_DEMO_ORIGIN` — exact browser origin allowed for CORS, for example
  `https://demo.example.com`. Same-origin requests do not need this header.
- `MES_PORTAL_DIR=/app/portal` — supplied by the image.
- `MES_DATA_DIR=/tmp/mes-data` — SQLite location in the image; container storage
  is ephemeral and must not be presented as durable data.

For durable demo data, set `MES_DEMO_DATABASE_URL` to a dedicated PostgreSQL
database and keep it separate from operational MES. The image has no production
credentials or PIMS/device connection.

Local desktop mode leaves `MES_PUBLIC_DEMO` unset and continues to bind only to
`127.0.0.1` using `MES_PORT`.

Build/check locally:

```powershell
docker build -t mes-api-demo .
docker run --rm -e MES_PUBLIC_DEMO_ORIGIN=https://demo.example.com -p 8080:80 mes-api-demo
curl http://127.0.0.1:8080/api/v1/health
```
