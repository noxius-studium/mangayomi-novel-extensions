const mangayomiSources = [
  {
    "name": "Writingclass",
    "id": 2664338212,
    "baseUrl": "https://writingclass.applykrdoo.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://writingclass.applykrdoo.com/",
    "dateFormat": "",
    "dateFormatLocale": "",
    "isNsfw": false,
    "hasCloudflare": true,
    "sourceCodeUrl": "",
    "apiUrl": "",
    "version": "1.0.8",
    "isManga": false,
    "itemType": 2,
    "isFullData": false,
    "appMinVerReq": "0.5.0",
    "additionalParams": "",
    "sourceCodeLanguage": 1,
    "notes": "WordPress novel host. Series index plus REST search.",
    "pkgPath": "novel/src/en/writingclass_v108.js"
  }
];

function wcDelay(ms) {
  return typeof setTimeout === "function"
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();
}

async function wcRetry(work, retries = 3, baseDelay = 700) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await work(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;
      await wcDelay(baseDelay * Math.pow(2, attempt));
    }
  }
  throw lastError;
}

class DefaultExtension extends MProvider {
  constructor() {
    super();
    this.client = new Client();
  }

  getPreference(key) {
    return new SharedPreferences().get(key);
  }

  getHeaders(url) {
    return {
      Referer: this.source.baseUrl,
      Origin: this.source.baseUrl,
      "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36"
    };
  }

  async requestText(url) {
    return await wcRetry(async () => {
      const response = await this.client.get(url, this.getHeaders(url));
      if (!response || response.statusCode !== 200) {
        throw new Error("HTTP " + (response ? response.statusCode : "none") + " for " + url);
      }
      const body = response.body;
      if (typeof body === "string" && body.includes("You are being rate limited")) {
        throw new Error("Rate limited by " + url);
      }
      return body;
    }, 3, 700);
  }

  async requestDoc(url) {
    return new Document(await this.requestText(url));
  }

  decodeEntities(value) {
    return String(value || "")
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)))
      .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, " ");
  }

  absolute(href) {
    if (!href) return "";
    if (href.startsWith("//")) return "https:" + href;
    if (href.startsWith("http")) return href;
    return this.source.baseUrl + (href.startsWith("/") ? href : "/" + href);
  }

  parseSeriesList(doc) {
    const list = [];
    doc.select("article.maindet").forEach((item) => {
      const linkNode = item.selectFirst(".mdthumb a[href]") || item.selectFirst("h2 a[href]");
      const titleNode = item.selectFirst('h2[itemprop="headline"] a') || item.selectFirst("h2 a");
      if (!linkNode || !titleNode) return;
      const img = linkNode.selectFirst("img[src]");
      let imageUrl = img ? img.attr("src") : "";
      if (imageUrl.startsWith("//")) imageUrl = "https:" + imageUrl;
      list.push({
        name: this.decodeEntities(titleNode.attr("title") || titleNode.text),
        link: this.absolute(linkNode.getHref),
        imageUrl
      });
    });
    return list;
  }

  async getPopular(page) {
    const url = page <= 1
      ? this.source.baseUrl + "/series/"
      : this.source.baseUrl + "/series/page/" + page + "/";
    const doc = await this.requestDoc(url);
    const list = this.parseSeriesList(doc);
    return { list, hasNextPage: list.length > 0 && !!doc.selectFirst(".pagination a.next") };
  }

  async getLatestUpdates(page) {
    const url = this.source.baseUrl +
      "/wp-json/wp/v2/posts?orderby=date&order=desc&per_page=20&page=" + page +
      "&_fields=link,title";
    const body = await this.requestText(url);
    const payload = JSON.parse(body);
    const list = [];
    const seen = new Set();
    for (const item of payload) {
      if (!item.link) continue;
      const slug = item.link.replace(/\/$/, "").split("/").slice(-1)[0];
      const seriesSlug = slug.replace(/-\d+$/, "");
      if (!seriesSlug || seen.has(seriesSlug)) continue;
      seen.add(seriesSlug);
      const title = this.decodeEntities(item.title.rendered).replace(/\s+\d+$/, "");
      list.push({
        name: title,
        link: this.source.baseUrl + "/series/" + seriesSlug + "/",
        imageUrl: ""
      });
    }
    return { list, hasNextPage: list.length > 0 };
  }

  async search(query, page) {
    const normalized = String(query || "").replace(/[’']s\b/g, "").replace(/[’']/g, "");
    const tokens = normalized.toLowerCase().split(/\s+/).filter((t) => t.length >= 3);
    // Short stems absorb one-letter typos (e.g. "alex" -> "ale" -> "Alec").
    const stems = Array.from(new Set(
      tokens.map((t) => t.slice(0, 3)).filter((t) => t.length >= 3)
    ));
    const found = new Map();

    const add = (item) => {
      if (!item || !item.name || !item.link) return;
      const key = item.link.toLowerCase();
      if (!found.has(key)) found.set(key, item);
    };

    const restQueries = [query];
    for (const token of tokens) restQueries.push(token);
    for (const stem of stems) restQueries.push(stem);
    for (const term of restQueries) {
      try {
        const url = this.source.baseUrl +
          "/wp-json/wp/v2/search?search=" + encodeURIComponent(term) +
          "&per_page=20&page=" + page;
        const payload = JSON.parse(await this.requestText(url));
        for (const item of payload) {
          if (item.subtype !== "series" || !item.url) continue;
          add({
            name: this.decodeEntities(item.title),
            link: this.absolute(item.url),
            imageUrl: "",
            score: 2
          });
        }
      } catch (error) {
        // Try the next term.
      }
    }

    for (let archivePage = 1; archivePage <= 5; archivePage++) {
      try {
        const archiveUrl = archivePage <= 1
          ? this.source.baseUrl + "/series/"
          : this.source.baseUrl + "/series/page/" + archivePage + "/";
        const archive = await this.requestDoc(archiveUrl);
        for (const item of this.parseSeriesList(archive)) {
          const name = item.name.toLowerCase();
          const exact = tokens.filter((token) => name.includes(token)).length;
          const fuzzy = stems.filter((stem) => name.includes(stem)).length;
          const score = exact * 2 + fuzzy;
          if (score > 0) add({ ...item, score });
        }
      } catch (error) {
        // Keep the results gathered so far.
      }
    }

    const list = Array.from(found.values())
      .sort((a, b) => (b.score || 0) - (a.score || 0) || a.name.localeCompare(b.name))
      .slice(0, 30);
    return { list, hasNextPage: list.length > 0 };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url);
    const h1 = doc.selectFirst("h1");
    const name = h1 ? h1.text : "";
    const coverNode = doc.selectFirst(".mdthumb img[src]") || doc.selectFirst('img[itemprop="image"]');
    let cover = coverNode ? coverNode.attr("src") : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    const descriptionNode = doc.selectFirst(".contexcerpt p") ||
      doc.selectFirst(".entry-content p") ||
      doc.selectFirst(".desc p") ||
      doc.selectFirst(".summary p");
    const description = descriptionNode ? descriptionNode.text : "";

    const chapters = [];
    doc.select(".eplister ul li").forEach((item) => {
      const link = item.selectFirst("a[href]");
      if (!link) return;
      const num = item.selectFirst(".epl-num");
      const title = item.selectFirst(".epl-title");
      const date = item.selectFirst(".epl-date");
      chapters.push({
        name: (num ? num.text : "") + (title ? " · " + title.text : ""),
        url: this.absolute(link.getHref),
        scanlator: "",
        dateUpload: date ? String(new Date(date.text).valueOf()) : "0"
      });
    });

    return {
      name,
      link: url,
      imageUrl: cover,
      description,
      author: "",
      genre: [],
      status: 0,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const slug = String(url).replace(/\/$/, "").split("/").slice(-1)[0];
    if (slug) {
      try {
        const api = this.source.baseUrl +
          "/wp-json/wp/v2/posts?slug=" + encodeURIComponent(slug) +
          "&_fields=content";
        const payload = JSON.parse(await this.requestText(api));
        if (payload.length > 0 && payload[0].content && payload[0].content.rendered) {
          return this.cleanHtmlContent(payload[0].content.rendered);
        }
      } catch (error) {
        // Fall back to parsing the chapter page HTML.
      }
    }
    const doc = await this.requestDoc(url);
    const body = doc.selectFirst(".read-content") ||
      doc.selectFirst(".epcontent.entry-content") ||
      doc.selectFirst(".entry-content");
    if (!body) throw new Error("Content not found: " + url);
    return this.cleanHtmlContent(body.outerHtml);
  }

  cleanHtmlContent(html) {
    const doc = new Document(String(html));
    const paras = doc.select("p").map((node) => node.text);
    return paras
      .map((text) => this.decodeEntities(text).replace(/\u00a0/g, " ").trim())
      .filter((text) => text.length > 0)
      .map((text) => "<p>" + text + "</p>")
      .join("\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
