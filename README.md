# Orion Ventures

Static site plus one server route. Analyze Pitch sends the text to Grok and returns a score, summary, strengths, gaps, and a matched investor type.

The API key stays on the server. It is not in the HTML.

## Run locally

Node 20 or newer.

```bash
cp .env.example .env
```

Put a key from https://console.x.ai/team/default/api-keys in `.env` as `XAI_API_KEY=...`.

```bash
npm start
```

Open http://127.0.0.1:8080/

## GitHub

From this folder:

```bash
git init
git add .
git commit -m "Add Orion Ventures site and Narrative Lab."
gh repo create orion-ventures --public --source=. --remote=origin --push
```

Do not commit `.env`.

GitHub Pages can show the HTML, but it cannot keep the key private, so Analyze Pitch will not run there.

## DigitalOcean

App Platform reads this repo from GitHub.

1. Create an app from the GitHub repository and the `main` branch.
2. Choose a Web Service, not a static site. The free static plan has no place to run the review route.
3. Run command: `npm start`. HTTP port: `8080`.
4. Add an environment variable named `XAI_API_KEY`. Mark it encrypted. Paste the key there, not into the repository.
5. Deploy. DigitalOcean prints a public URL.

Each push to `main` can redeploy if deploy-on-push is on.
