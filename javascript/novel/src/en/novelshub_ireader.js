const mangayomiSources = [
  {
    "name": "Novelshub",
    "id": 1882511318,
    "baseUrl": "https://novelshub.org",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelshub.org/",
    "dateFormat": "",
    "dateFormatLocale": "",
    "isNsfw": false,
    "hasCloudflare": false,
    "sourceCodeUrl": "",
    "apiUrl": "",
    "version": "1.0.0",
    "isManga": false,
    "itemType": 2,
    "isFullData": false,
    "appMinVerReq": "0.5.0",
    "additionalParams": "",
    "sourceCodeLanguage": 1,
    "notes": "Behavioral port from IReader. JSON API listings, RSC chapter payload with HTML fallback.",
    "pkgPath": "novel/src/en/novelshub_ireader.js"
  }
];

function cfDelay(ms) {
  return typeof setTimeout === "function"
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();
}

async function cfRetry(work, retries = 3, baseDelay = 700) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await work(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;
      await cfDelay(baseDelay * Math.pow(2, attempt));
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

  async requestText(url, headers) {
    return await cfRetry(async () => {
      const response = headers
        ? await this.client.get(url, headers)
        : await this.client.get(url);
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

  async requestResponse(url, headers) {
    return await cfRetry(async () => {
      const response = headers
        ? await this.client.get(url, headers)
        : await this.client.get(url);
      if (!response || response.statusCode !== 200) {
        throw new Error("HTTP " + (response ? response.statusCode : "none") + " for " + url);
      }
      const body = response.body;
      if (typeof body === "string" && body.includes("You are being rate limited")) {
        throw new Error("Rate limited by " + url);
      }
      return response;
    }, 3, 700);
  }

  async requestDoc(url, headers) {
    return new Document(await this.requestText(url, headers));
  }

  absolute(href) {
    if (!href) return "";
    if (href.startsWith("http")) return href;
    if (href.startsWith("//")) return "https:" + href;
    return this.source.baseUrl + (href.startsWith("/") ? href : "/" + href);
  }

  statusFromText(text) {
    const value = String(text || "");
    if (/complete|completed|finished/i.test(value)) return 1;
    if (/ongoing|releasing|active|in progress/i.test(value)) return 0;
    return 5;
  }

  dateMs(value) {
    const ms = new Date(value).valueOf();
    return String(isNaN(ms) ? 0 : ms);
  }

  mapSeries(rows) {
    return (Array.isArray(rows) ? rows : []).map((obj) => {
      const slug = obj.slug || "";
      let cover = obj.coverImage || obj.cover || "";
      if (cover && !/^https?:/i.test(cover)) cover = this.source.baseUrl + cover;
      return { name: obj.title || "", link: this.source.baseUrl + "/series/novel/" + slug, imageUrl: cover };
    }).filter((row) => row.name);
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/api/series?page=" + page + "&limit=20&sort=latest";
    const payload = JSON.parse(await this.requestText(url, this.getHeaders(url)));
    return { list: this.mapSeries(payload.data), hasNextPage: !!(payload.meta && payload.meta.hasMore) };
  }

  async getLatestUpdates(page) {
    const url = this.source.baseUrl + "/api/series?page=" + page + "&limit=20&sort=latest";
    const payload = JSON.parse(await this.requestText(url, this.getHeaders(url)));
    return { list: this.mapSeries(payload.data), hasNextPage: !!(payload.meta && payload.meta.hasMore) };
  }

  async search(query, page, filters) {
    const q = String(query || "").trim();
    if (q) {
      const url = this.source.baseUrl + "/api/search?q=" + encodeURIComponent(q) + "&limit=20";
      const payload = JSON.parse(await this.requestText(url, this.getHeaders(url)));
      return { list: this.mapSeries(payload.series), hasNextPage: false };
    }
    const sorts = ["latest", "popular", "rating", "name"];
    const types = ["", "WEB_NOVEL", "LIGHT_NOVEL", "MANHWA", "MANGA", "MANHUA"];
    const statuses = ["", "ONGOING", "COMPLETED", "ON_HIATUS", "CANCELLED"];
    const genres = ["", "action", "adventure", "comedy", "drama", "fantasy", "harem", "historical", "horror", "isekai", "martial-arts", "mature", "mystery", "psychological", "romance", "sci-fi", "seinen", "slice-of-life", "supernatural", "tragedy"];
    const sort = filters && filters[1] ? filters[1].state : 0;
    let url = this.source.baseUrl + "/api/series?page=" + page + "&limit=20&sort=" + (sorts[sort] || "latest");
    const type = filters && filters[2] ? filters[2].state : 0;
    const status = filters && filters[3] ? filters[3].state : 0;
    const genre = filters && filters[4] ? filters[4].state : 0;
    if (types[type]) url += "&type=" + types[type];
    if (statuses[status]) url += "&status=" + statuses[status];
    if (genres[genre]) url += "&genre=" + genres[genre];
    const payload = JSON.parse(await this.requestText(url, this.getHeaders(url)));
    return { list: this.mapSeries(payload.data), hasNextPage: !!(payload.meta && payload.meta.hasMore) };
  }

  chapterNumber(key) {
    const match = String(key).match(/\/chapter\/(\d+)/);
    return match ? parseInt(match[1], 10) : 0;
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const h1 = doc.selectFirst("h1");
    const ogTitle = doc.selectFirst("meta[property=og:title]");
    let title = h1 ? String(h1.text).trim() : "";
    if (!title && ogTitle) title = ogTitle.attr("content") || "";
    if (/JavaScript|Loading|Just a moment|noveldex\.io|Chapter Not Found/i.test(title)) title = "";
    const parts = url.split("/").filter(Boolean);
    const slug = parts.length ? parts[parts.length - 1] : "";
    if (!title) title = slug.replace(/-/g, " ");
    const coverNode = doc.selectFirst("meta[property=og:image]");
    const descNode = doc.selectFirst("meta[property=og:description]");
    const authorNode = doc.selectFirst("meta[name=author]");

    const raw = await this.requestText(url, this.getHeaders(url));
    const entries = raw.match(/self\.__next_f\.push\(\[1,"[\s\S]*?"\]\)/g) || [];
    const chapters = [];
    for (const entry of entries) {
      let payload = entry.replace(/^self\.__next_f\.push\(\[1,"/, "").replace(/"\]\)$/, "");
      payload = payload.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      const match = payload.match(/"allChapters":\s*(\[[\s\S]*?\])\s*,\s*"prevChapter"/);
      if (!match) continue;
      try {
        const list = JSON.parse(match[1]);
        list.forEach((chapter) => {
          if (chapter.isLocked && !chapter.isFree) return;
          chapters.push({
            name: "Chapter " + chapter.number + ": " + (chapter.title || ""),
            url: this.source.baseUrl + "/series/novel/" + slug + "/chapter/" + chapter.number,
            scanlator: "",
            dateUpload: "0"
          });
        });
        if (chapters.length) break;
      } catch (error) {
        continue;
      }
    }
    if (!chapters.length) {
      doc.select("a[href*='/chapter/']").forEach((item) => {
        const href = item.getHref || "";
        const match = href.match(/\/chapter\/(\d+)/);
        const text = String(item.text).trim();
        if (!match || !text || /Start Reading|Begin Reading/i.test(text)) return;
        chapters.push({
          name: text,
          url: this.source.baseUrl + "/series/novel/" + slug + "/chapter/" + match[1],
          scanlator: "",
          dateUpload: "0"
        });
      });
    }
    const seen = new Set();
    const unique = chapters.filter((chapter) => {
      if (seen.has(chapter.url)) return false;
      seen.add(chapter.url);
      return true;
    });
    unique.sort((a, b) => this.chapterNumber(a.url) - this.chapterNumber(b.url));
    return {
      name: title,
      link: url,
      imageUrl: coverNode ? coverNode.attr("content") : "",
      description: descNode ? descNode.attr("content") : "",
      author: authorNode ? authorNode.attr("content") : "",
      genre: [],
      status: 5,
      chapters: unique
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst(".protected-content");
    return node ? node.outerHtml : "<p>Chapter content not available.</p>";
  }

  cleanHtmlContent(html) {
    const doc = new Document(String(html));
    const paras = doc.select("p").map((node) => String(node.text).trim()).filter(Boolean);
    if (paras.length) return paras.join("\n\n");
    const node = doc.selectFirst(".protected-content") || doc.selectFirst("body");
    return node ? String(node.text).split("\n").map((s) => s.trim()).filter(Boolean).join("\n") : "";
  }

  getFilterList() {
    return [
      { type_name: "TitleFilter", name: "Title", state: "" },
      {
        type_name: "SelectFilter", name: "Sort By", state: 0,
        values: ["Latest", "Popular", "Top Rated", "Name"].map((name, i) => ({ name, value: String(i) }))
      },
      {
        type_name: "SelectFilter", name: "Type", state: 0,
        values: ["All", "Web Novel", "Light Novel", "Manhwa", "Manga", "Manhua"].map((name, i) => ({ name, value: String(i) }))
      },
      {
        type_name: "SelectFilter", name: "Status", state: 0,
        values: ["All", "Ongoing", "Completed", "Hiatus", "Cancelled"].map((name, i) => ({ name, value: String(i) }))
      },
      {
        type_name: "SelectFilter", name: "Genre", state: 0,
        values: ["All", "Action", "Adventure", "Comedy", "Drama", "Fantasy", "Harem", "Historical", "Horror", "Isekai", "Martial Arts", "Mature", "Mystery", "Psychological", "Romance", "Sci-Fi", "Seinen", "Slice of Life", "Supernatural", "Tragedy"].map((name, i) => ({ name, value: String(i) }))
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
