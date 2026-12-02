const mangayomiSources = [
  {
    "name": "Rainofsnow",
    "id": 3856851830,
    "baseUrl": "https://rainofsnow.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://rainofsnow.com/",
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
    "notes": "Ported from IReader. Genre query mapping and relative link resolution.",
    "pkgPath": "novel/src/en/rainofsnow_ireader.js"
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

  async requestPostText(url, headers, body) {
    return await cfRetry(async () => {
      const response = await this.client.post(url, headers, body);
      if (!response || response.statusCode !== 200) {
        throw new Error("HTTP " + (response ? response.statusCode : "none") + " for " + url);
      }
      const text = response.body;
      if (typeof text === "string" && text.includes("You are being rate limited")) {
        throw new Error("Rate limited by " + url);
      }
      return text;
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

  link(node) {
    if (!node) return "";
    const href = node.getHref || node.attr("href") || "";
    return this.absolute(typeof href === "string" ? href : String(href));
  }

  parseDate(value) {
    const text = String(value || "").trim();
    if (!text) return "0";
    const relative = text.match(/(\d+)\s*(second|sec|minute|min|hour|day|week|month|year)s?\s*ago/i);
    if (relative) {
      const amount = parseInt(relative[1], 10);
      const unit = relative[2].toLowerCase();
      const factors = { second: 1000, sec: 1000, minute: 60000, min: 60000, hour: 3600000, day: 86400000, week: 604800000, month: 2592000000, year: 31536000000 };
      return String(Date.now() - amount * (factors[unit] || 0));
    }
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? String(parsed) : "0";
  }

  async listings(endpoint, selector, page, genre) {
    const slug = endpoint.replace("{page}", String(page)) + (genre || "");
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = [];
    doc.select(selector).forEach((item) => {
      const nameNode = item.selectFirst("h3");
      const linkNode = item.selectFirst("h3 > a");
      if (!nameNode || !linkNode) return;
      const coverNode = item.selectFirst("img");
      list.push({
        name: String(nameNode.text || "").trim(),
        link: this.link(linkNode),
        imageUrl: coverNode ? coverNode.attr("data-src") || coverNode.attr("src") || "" : ""
      });
    });
    const next = doc.selectFirst(".pagination a.next, a.next_page, .next");
    return { list, hasNextPage: list.length > 0 && !!next };
  }

  async getPopular(page) {
    return await this.listings("/novels/page/{page}/", ".minbox", page);
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page, filters) {
    const genres = [
      "", "?n_orderby=16", "?n_orderby=11", "?n_orderby=776", "?n_orderby=342",
      "?n_orderby=13", "?n_orderby=3", "?n_orderby=7", "?n_orderby=343",
      "?n_orderby=341", "?n_orderby=778", "?n_orderby=12", "?n_orderby=339",
      "?n_orderby=769", "?n_orderby=5", "?n_orderby=14", "?n_orderby=779",
      "?n_orderby=780", "?n_orderby=777"
    ];
    const selected = filters && filters[0] ? genres[filters[0].state] || "" : "";
    const slug = "/?s=" + encodeURIComponent(query || "") + selected;
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = [];
    doc.select(".minbox").forEach((item) => {
      const nameNode = item.selectFirst("h3");
      const linkNode = item.selectFirst("h3 > a");
      if (!nameNode || !linkNode) return;
      const coverNode = item.selectFirst("img");
      list.push({
        name: String(nameNode.text || "").trim(),
        link: this.link(linkNode),
        imageUrl: coverNode ? coverNode.attr("data-src") || coverNode.attr("src") || "" : ""
      });
    });
    return { list, hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst(".text h2");
    const coverNode = doc.selectFirst(".imagboca1 img");
    const descNode = doc.selectFirst("#synop");
    const authorNode = doc.selectFirst("span:contains(Author) + a");
    const genre = doc.select("span:contains(Genre) + a").map((item) => item.text);
    const chapters = [];
    doc.select("#chapter .march1 li").forEach((item) => {
      const nameNode = item.selectFirst(".chapter");
      const linkNode = item.selectFirst("a");
      if (!nameNode || !linkNode) return;
      chapters.push({
        name: String(nameNode.text || "").trim(),
        url: this.link(linkNode),
        scanlator: "",
        dateUpload: "0"
      });
    });
    return {
      name: nameNode ? nameNode.text : "",
      link: url,
      imageUrl: coverNode ? coverNode.attr("data-src") || coverNode.attr("src") || "" : "",
      description: descNode ? descNode.text : "",
      author: authorNode ? authorNode.text : "",
      genre,
      status: 5,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst(".content");
    return node ? node.outerHtml : "";
  }

  cleanHtmlContent(html) {
    return String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/>\s+</g, ">\n<")
      .replace(/\n{2,}/g, "\n");
  }

  getFilterList() {
    return [{
      type_name: "SelectFilter",
      name: "Genre",
      state: 0,
      values: ["All", "Action", "Adventure", "Angst", "Chinese", "Comedy", "Drama", "Fantasy", "Japanese", "Korean", "Mature", "Mystery", "Original Novel", "Psychological", "Romance", "Sci-fi", "Slice of Life", "Supernatural", "Tragedy"]
        .map((name) => ({ name, value: name }))
    }];
  }

  getSourcePreferences() {
    return [];
  }
}
