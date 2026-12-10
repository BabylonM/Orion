const http = require("http");
const fs = require("fs");
const path = require("path");

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnv(path.join(__dirname, ".env"));

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const MAX_PITCH = 8000;
const HOUR = 60 * 60 * 1000;
const hits = new Map();

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

const SCHEMA = {
  type: "object",
  properties: {
    score: { type: "integer", minimum: 0, maximum: 100 },
    summary: { type: "string", minLength: 1, maxLength: 600 },
    strengths: {
      type: "array",
      minItems: 3,
      maxItems: 3,
      items: { type: "string", minLength: 1, maxLength: 140 },
    },
    weaknesses: {
      type: "array",
      minItems: 3,
      maxItems: 3,
      items: { type: "string", minLength: 1, maxLength: 140 },
    },
    recommendedInvestorType: { type: "string", minLength: 1, maxLength: 120 },
  },
  required: ["score", "summary", "strengths", "weaknesses", "recommendedInvestorType"],
  additionalProperties: false,
};

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length) return forwarded.split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}

function limited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((time) => now - time < HOUR);
  if (recent.length >= 12) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

function reviewText(data) {
  const message = (data.output || []).find((item) => item.type === "message");
  const part = (message?.content || []).find((item) => item.type === "output_text");
  return part?.text || data.output_text || "";
}

async function analyze(pitch) {
  const key = process.env.XAI_API_KEY;
  if (!key) {
    const error = new Error("The AI key is not set on the server yet.");
    error.status = 422;
    throw error;
  }

  const response = await fetch("https://api.x.ai/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "grok-4.7",
      input: [
        {
          role: "system",
          content:
            "You are Orion Narrative Lab for an early-stage software, AI, and infrastructure fund. Review only the pitch the founder pasted. Score narrative quality from 0 to 100. A score above 85 means it is ready for a partner meeting. Name three strengths and three gaps. Recommend the kind of investor that fits. Do not invent revenue, customers, or traction that the pitch does not state. This is narrative feedback, not investment advice.",
        },
        { role: "user", content: pitch },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "pitch_review",
          schema: SCHEMA,
        },
      },
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data?.error?.message || "The model did not answer.");
    error.status = 422;
    throw error;
  }

  const text = reviewText(data);
  let review;
  try {
    review = JSON.parse(text);
  } catch {
    const error = new Error("The model returned a review that could not be read.");
    error.status = 422;
    throw error;
  }
  return review;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 20_000) {
        reject(Object.assign(new Error("That pitch is too large."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "POST" && url.pathname === "/api/analyze") {
    try {
      if (limited(clientIp(req))) {
        send(res, 429, JSON.stringify({ error: "Too many reviews from this network. Try again later." }));
        return;
      }
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        send(res, 400, JSON.stringify({ error: "Send the pitch as JSON." }));
        return;
      }
      const pitch = String(body.pitch || "").trim();
      if (!pitch) {
        send(res, 400, JSON.stringify({ error: "Paste a pitch first." }));
        return;
      }
      if (pitch.length > MAX_PITCH) {
        send(res, 400, JSON.stringify({ error: "Keep the pitch under 8,000 characters." }));
        return;
      }
      const review = await analyze(pitch);
      send(res, 200, JSON.stringify(review));
    } catch (error) {
      if (res.headersSent || res.writableEnded) return;
      send(res, error.status || 500, JSON.stringify({ error: error.message || "Analysis failed." }));
    }
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, JSON.stringify({ error: "Method not allowed." }));
    return;
  }

  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith("/")) rel += "index.html";
  if (rel === "/") rel = "/index.html";
  const file = path.normalize(path.join(ROOT, rel));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
    send(res, 403, "Forbidden", "text/plain; charset=utf-8");
    return;
  }
  if (path.basename(file).startsWith(".")) {
    send(res, 404, "Not found", "text/plain; charset=utf-8");
    return;
  }

  fs.readFile(file, (error, buf) => {
    if (error) {
      send(res, 404, "Not found", "text/plain; charset=utf-8");
      return;
    }
    const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type });
    res.end(req.method === "HEAD" ? undefined : buf);
  });
});

server.listen(PORT, () => {
  console.log(`Orion Ventures listening on ${PORT}`);
});
