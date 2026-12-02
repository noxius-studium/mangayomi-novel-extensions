const mangayomiSources = [
  {
    "name": "Mvlempyr",
    "id": 3828535526,
    "baseUrl": "https://www.mvlempyr.io",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.mvlempyr.io/",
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
    "notes": "Behavioral port from IReader. WordPress JSON catalog and chapter API with converted tag id.",
    "pkgPath": "novel/src/en/mvlempyr_ireader.js"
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

  async allNovels() {
    if (this._allNovels) return this._allNovels;
    const url = "https://chap.heliosarchive.online/wp-json/wp/v2/mvl-novels?per_page=10000";
    const body = await this.requestText(url, this.getHeaders(url));
    const rows = JSON.parse(body);
    this._allNovels = (Array.isArray(rows) ? rows : []).map((obj) => ({
      name: obj.name || "",
      slug: obj.slug || "",
      cover: "https://assets.mvlempyr.app/images/600/" + (obj["novel-code"] || "") + ".webp",
      avgReview: Number(obj["average-review"] || 0),
      reviewCount: Number(obj["total-reviews"] || 0),
      chapterCount: Number(obj["total-chapters"] || 0),
      created: Number(obj.createdOn || 0)
    })).filter((novel) => novel.name && novel.slug);
    return this._allNovels;
  }

  async novelPage(query, sortIndex, page) {
    let rows = await this.allNovels();
    const q = String(query || "").trim().toLowerCase();
    if (q) rows = rows.filter((novel) => novel.name.toLowerCase().includes(q));
    const keys = ["reviewCount", "avgReview", "chapterCount", "created"];
    const key = keys[sortIndex] || "reviewCount";
    rows = rows.slice().sort((a, b) => b[key] - a[key]);
    const start = (page - 1) * 20;
    const end = Math.min(start + 20, rows.length);
    const list = (start < rows.length ? rows.slice(start, end) : []).map((novel) => ({
      name: novel.name,
      link: this.source.baseUrl + "/novel/" + novel.slug,
      imageUrl: novel.cover
    }));
    return { list, hasNextPage: end < rows.length };
  }

  async getPopular(page) {
    return await this.novelPage("", 0, page);
  }

  async getLatestUpdates(page) {
    return await this.novelPage("", 3, page);
  }

  async search(query, page, filters) {
    const sortIndex = filters && filters[0] && typeof filters[0].state === "number" ? filters[0].state : 0;
    return await this.novelPage(query, sortIndex, page);
  }

  convertNovelId(code) {
    const t = 1999999997n;
    let u = 1n;
    let c = 7n % t;
    let d = BigInt(code);
    while (d > 0n) {
      if ((d & 1n) === 1n) u = (u * c) % t;
      c = (c * c) % t;
      d >>= 1n;
    }
    return u.toString();
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h1.novel-title");
    const coverNode = doc.selectFirst("img.novel-image");
    const descNode = doc.selectFirst("div.synopsis.w-richtext");
    const statusNode = doc.selectFirst(".novelstatustextlarge");
    let author = "";
    doc.select("div.additionalinfo.tm10 > div.textwrapper").forEach((item) => {
      const divs = item.select("div");
      if (divs.length >= 2 && String(divs[0].text).includes("Author")) author = String(divs[1].text).trim();
    });
    const genre = doc.select(".genre-tags").map((node) => String(node.text).trim());
    const codeNode = doc.selectFirst("#novel-code");
    const chapters = [];
    if (codeNode && String(codeNode.text).trim()) {
      const tag = this.convertNovelId(String(codeNode.text).trim());
      let page = 1;
      while (true) {
        const api = "https://chap.heliosarchive.online/wp-json/wp/v2/posts?tags=" + tag + "&per_page=500&page=" + page;
        const response = await this.requestResponse(api, this.getHeaders(api));
        let totalPages = 1;
        const headers = response.headers || {};
        Object.keys(headers).forEach((k) => {
          if (k.toLowerCase() === "x-wp-totalpages") totalPages = Number(headers[k]) || 1;
        });
        let posts = [];
        try { posts = JSON.parse(response.body); } catch (error) { posts = []; }
        (Array.isArray(posts) ? posts : []).forEach((post) => {
          const acf = post.acf || {};
          const number = acf.chapter_number || "0";
          const code = acf.novel_code || "";
          chapters.push({
            name: acf.ch_name || "Chapter",
            url: this.source.baseUrl + "/chapter/" + code + "-" + number,
            scanlator: "",
            dateUpload: this.dateMs(post.date || 0)
          });
        });
        if (page >= totalPages) break;
        page++;
      }
    }
    chapters.reverse();
    return {
      name: titleNode ? String(titleNode.text).trim() : "",
      link: url,
      imageUrl: coverNode ? coverNode.attr("src") : "",
      description: descNode ? String(descNode.text).trim() : "",
      author: author,
      genre: genre,
      status: this.statusFromText(statusNode ? statusNode.text : ""),
      chapters: chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("#chapter > span") || doc.selectFirst("#chapter");
    return node ? node.outerHtml : "";
  }

  cleanHtmlContent(html) {
    return String(html).split(/<br\s*\/?>\n?/i)
      .map((line) => line.replace(/<[^>]+>/g, "").trim())
      .filter(Boolean).join("\n");
  }

  getFilterList() {
    return [
      { type_name: "TitleFilter", name: "Title", state: "" },
      {
        type_name: "SelectFilter",
        name: "Order By",
        state: 0,
        values: [
          { name: "Most Reviewed", value: "0" },
          { name: "Best Rated", value: "1" },
          { name: "Chapter Count", value: "2" },
          { name: "Latest Added", value: "3" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
