const mangayomiSources = [
  {
    "name": "NovelBin",
    "id": 3940004403,
    "baseUrl": "https://novelbin.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelbin.com/",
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
    "notes": "Behavioral port from IReader. Row listing, /b/ slug keys and chapter-number ordering.",
    "pkgPath": "novel/src/en/novelbin_ireader.js"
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

  parseRows(doc) {
    const list = [];
    doc.select(".row").forEach((item) => {
      const linkNode = item.selectFirst("h3.novel-title a");
      if (!linkNode) return;
      const href = linkNode.getHref || linkNode.attr("href") || "";
      const idx = href.indexOf("/b/");
      if (idx < 0) return;
      const slug = href.slice(idx + 3).split(/[?#]/)[0].replace(/^\/+|\/+$/g, "");
      if (!slug) return;
      const coverNode = item.selectFirst("img.cover");
      let cover = coverNode ? (coverNode.attr("data-src") || coverNode.attr("src") || "") : "";
      if (cover.startsWith("//")) cover = "https:" + cover;
      list.push({
        name: String(linkNode.attr("title") || linkNode.text).trim(),
        link: this.source.baseUrl + "/b/" + slug,
        imageUrl: cover
      });
    });
    return list;
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/sort/latest?page=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseRows(doc);
    return { list, hasNextPage: list.length > 0 };
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page, filters) {
    const q = String(query || "").trim();
    let url;
    if (q) {
      url = this.source.baseUrl + "/search?keyword=" + encodeURIComponent(q) + "&page=" + page;
    } else {
      url = this.source.baseUrl + "/sort/latest?page=" + page;
      const sorts = ["", "", "popular", "rating", "name"];
      const sort = filters && filters[1] ? filters[1].state : 0;
      if (sorts[sort]) url += "&sort=" + sorts[sort];
      const genres = ["", "action", "adult", "adventure", "anime-comics", "comedy", "drama", "eastern", "ecchi", "fantasy", "game", "harem", "historical", "horror", "isekai", "martial-arts", "mature", "mystery", "psychological", "romance", "school-life", "sci-fi", "seinen", "slice-of-life", "supernatural", "tragedy", "wuxia", "xianxia", "xuanhuan"];
      const genre = filters && filters[2] ? filters[2].state : 0;
      if (genre > 0 && genres[genre]) url += "&genre=" + genres[genre];
    }
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseRows(doc);
    return { list, hasNextPage: list.length > 0 };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h3.title") || doc.selectFirst("meta[property=og:title]");
    let title = titleNode ? String(titleNode.text || titleNode.attr("content") || "") : "";
    if (/Loading/i.test(title)) title = "";
    const coverNode = doc.selectFirst("meta[property=og:image]");
    const descNode = doc.selectFirst(".novel-description-block") || doc.selectFirst("#novel-description-content") || doc.selectFirst("meta[property=og:description]");
    const authorNode = doc.selectFirst(".novel-info .author a") || doc.selectFirst("meta[property=og:novel:author]");
    const rows = [];
    const seen = new Set();
    doc.select("#list-chapter a[href*='/chapter-'], .chapter-item a[href*='/chapter-']").forEach((item) => {
      const href = item.getHref || item.attr("href") || "";
      const match = href.match(/\/chapter-(\d+)-/);
      if (!match) return;
      const nameNode = item.selectFirst(".nchr-text");
      const name = String(nameNode ? nameNode.text : item.text).trim();
      if (!name || /start reading/i.test(name)) return;
      const link = this.absolute(href);
      if (seen.has(link)) return;
      seen.add(link);
      rows.push({ name, link, num: parseInt(match[1], 10) });
    });
    rows.sort((a, b) => a.num - b.num);
    const chapters = rows.map((row) => ({ name: row.name, url: row.link, scanlator: "", dateUpload: "0" }));
    return {
      name: title,
      link: url,
      imageUrl: coverNode ? coverNode.attr("content") : "",
      description: descNode ? String(descNode.text || descNode.attr("content") || "").trim() : "",
      author: authorNode ? String(authorNode.text || authorNode.attr("content") || "").trim() : "",
      genre: [],
      status: 5,
      chapters: chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("#chr-content") || doc.selectFirst(".chr-c") || doc.selectFirst(".chapter-content");
    return node ? node.outerHtml : "";
  }

  cleanHtmlContent(html) {
    const doc = new Document(String(html));
    const paras = doc.select("p").map((node) => String(node.text).trim()).filter(Boolean);
    if (paras.length) return paras.join("\n\n");
    const body = doc.selectFirst("body");
    return body ? String(body.text).split("\n").map((s) => s.trim()).filter(Boolean).join("\n") : "";
  }

  getFilterList() {
    const genreNames = ["All", "Action", "Adult", "Adventure", "Anime & comics", "Comedy", "Drama", "Eastern", "Ecchi", "Fantasy", "Game", "Harem", "Historical", "Horror", "Isekai", "Martial arts", "Mature", "Mystery", "Psychological", "Romance", "School life", "Sci-fi", "Seinen", "Slice of life", "Supernatural", "Tragedy", "Wuxia", "Xianxia", "Xuanhuan"];
    return [
      { type_name: "TitleFilter", name: "Title", state: "" },
      {
        type_name: "SelectFilter",
        name: "Sort By",
        state: 0,
        values: ["Latest", "Popular", "Rating", "Name"].map((name, i) => ({ name, value: String(i) }))
      },
      {
        type_name: "SelectFilter",
        name: "Genre",
        state: 0,
        values: genreNames.map((name, i) => ({ name, value: String(i) }))
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
