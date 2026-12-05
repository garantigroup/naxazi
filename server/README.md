# GARANTI Studio — private shared project server

The same editor is served by a Python WSGI API with SQLite. GitHub Pages keeps its existing local storage mode. The hosted server's URL is the shared, authenticated editor. It never writes customer records or passwords to GitHub.

## Recommended hosted setup (Railway or another Docker host)
1. Deploy this repository using its root Dockerfile.
2. Mount a persistent volume at `/data`. Do not deploy without a persistent volume: otherwise projects can disappear on redeploy.
3. Set `GARANTI_USERNAME=garanti` and a strong, unique `GARANTI_PASSWORD` (12+ characters; preferably 24+). Set these as private service variables, not in Git.
4. Generate a public HTTPS domain. The host routes to `PORT` (defaults to 8000). Health endpoint: `/healthz`. Optionally set `PUBLIC_ORIGIN` to the exact HTTPS origin.
5. Open the generated HTTPS URL and log in. Other devices use the same URL and credentials. The browser's Basic authentication cache is browser-dependent; login may be required again after closing a browser.
6. Only after testing the server and migrating projects should the Pages URL be redirected to the HTTPS server.

## Local test / self-host
Copy .env.example to .env, set the password, run `docker compose up -d --build` and open http://127.0.0.1:8000. The compose port is intentionally loopback-only. For public hosting, put an HTTPS reverse proxy in front; never send Basic authentication over public HTTP. The named volume holds the SQLite database.

## Data and migration
Use Projects → Export in the existing GitHub Pages browser; use Projects → Import in the authenticated server. Export files contain private customer data; keep them secure. Import skips existing IDs instead of overwriting. Other origins (including teslamap.github.io) have separate browser databases; those must be exported on their own origin. No local database is deleted by this change.
Projects, drawing pages, dimensions and embedded photo data are stored in SQLite. Maximum request size 64 MiB, 300 pages per project. Revisions prevent silent overwrites or re-creating deleted projects from stale editors. On conflict, save the current drawing as a separate copy using the save-status button. The current drawing is held in browser memory while a server save is pending; if offline, do not close the page before a successful save. Server mode requires network access.
Use regular encrypted backups of the persistent data volume (SQLite online backup API, or stop the app before copying the database). Do not delete the volume.

## Tests
`python -m unittest discover -s server -p 'test_*.py'`
