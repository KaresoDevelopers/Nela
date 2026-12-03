const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

function respond(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function decodeHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number)))
    .replace(/&#x([\da-f]+);/gi, (_, number) => String.fromCodePoint(parseInt(number, 16)))
    .replace(/\s+/g, " ")
    .trim();
}

function resultUrl(href: string): string | null {
  try {
    const parsed = new URL(decodeHtml(href), "https://html.duckduckgo.com");
    const redirected = parsed.searchParams.get("uddg");
    const target = redirected ? new URL(redirected) : parsed;
    return target.protocol === "https:" || target.protocol === "http:" ? target.toString() : null;
  } catch {
    return null;
  }
}

function extractResults(html: string) {
  const results = [];
  const anchors = [...html.matchAll(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  for (const [index, link] of anchors.entries()) {
    const url = resultUrl(link[1]);
    if (!url) continue;
    const end = anchors[index + 1]?.index ?? html.length;
    const nearby = html.slice(link.index! + link[0].length, end);
    const snippet = nearby.match(/<(?:a|div|td)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/i);
    results.push({
      title: decodeHtml(link[2]),
      url,
      snippet: decodeHtml(snippet?.[1] || ""),
    });
    if (results.length === 5) break;
  }
  return results;
}

async function searchWikipedia(query: string) {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  url.search = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    list: "search",
    srnamespace: "0",
    srlimit: "5",
    srsearch: query,
  }).toString();
  const response = await fetch(url, {
    headers: { "User-Agent": "NELA/1.0 (https://karesodevelopers.github.io/Nela/)" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Wikipedia search returned ${response.status}.`);
  const payload = await response.json();
  return (payload?.query?.search || []).map((item: { title?: string; snippet?: string }) => ({
    title: item.title || "Wikipedia result",
    snippet: decodeHtml(item.snippet || ""),
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent((item.title || "").replace(/ /g, "_"))}`,
  }));
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond({ error: "Use POST for web search." }, 405);

  const authorization = request.headers.get("Authorization") || "";
  const apiKey = request.headers.get("apikey") || "";
  const projectUrl = Deno.env.get("SUPABASE_URL") || "";
  if (!authorization.startsWith("Bearer ") || !apiKey || !projectUrl) {
    return respond({ error: "Sign in to NELA before searching." }, 401);
  }

  // Verify the caller's Supabase session and require a real account.
  const accountResponse = await fetch(`${projectUrl}/auth/v1/user`, {
    headers: { apikey: apiKey, Authorization: authorization },
  });
  if (!accountResponse.ok) return respond({ error: "Your NELA session expired. Sign in again." }, 401);

  let query = "";
  try {
    const body = await request.json();
    query = typeof body?.query === "string" ? body.query.trim().slice(0, 500) : "";
  } catch {
    return respond({ error: "Send a search question." }, 400);
  }
  if (!query) return respond({ error: "Type a question to search for." }, 400);

  try {
    let results: Array<{ title: string; url: string; snippet: string }> = [];
    try {
      const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const searchResponse = await fetch(searchUrl, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; NELA/1.0; +https://nela.app)" },
        signal: AbortSignal.timeout(12_000),
      });
      if (!searchResponse.ok) throw new Error(`Search provider returned ${searchResponse.status}.`);
      results = extractResults(await searchResponse.text());
    } catch (error) {
      console.warn("DuckDuckGo search unavailable; trying the factual-search fallback.", error);
    }
    if (!results.length) results = await searchWikipedia(query);
    if (!results.length) {
      return respond({ answer: `I couldn't find web results for “${query}”. Try a shorter or more specific search.`, online: true, results: [] });
    }

    const lines = results.map((item, index) =>
      `${index + 1}. ${item.title}\n${item.snippet || "Open the source for details."}\n${item.url}`
    );
    const answer = `Web results for “${query}”\n\n${lines.join("\n\n")}\n\nThese are search excerpts. Open a source to verify details.`;
    return respond({ answer, online: true, results });
  } catch (error) {
    console.error("NELA search failed:", error);
    return respond({ error: "NELA's web search services are temporarily unavailable. Try again in a moment." }, 502);
  }
});
