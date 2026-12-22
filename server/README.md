# GARANTI Studio — public shared project server

The hosted editor and project API are publicly accessible without an account or password. Anyone who knows the URL can list, read, create, edit and delete projects, including customer details, drawings and embedded photos. Do not store confidential or personal customer data on this public instance.

## Hosted setup
1. Deploy the repository using the root Dockerfile or the Cloudflare Worker configuration.
2. Bind a persistent database/volume as required by the selected host. Do not deploy without persistent storage: otherwise projects can disappear on redeploy.
3. No GARANTI_USERNAME or GARANTI_PASSWORD secret is required for the public editor.
4. Use HTTPS. Health endpoint: /healthz.

## Data and migration
Projects, drawing pages, dimensions and embedded photo data remain stored in the existing database. No project data is migrated, reset or deleted by disabling authentication. Existing export/import and revision checks remain in place. Keep regular backups of persistent storage.
