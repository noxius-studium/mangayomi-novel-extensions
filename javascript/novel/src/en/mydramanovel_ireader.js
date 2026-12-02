const mangayomiSources = [
  {
    "name": "MyDamaNovel",
    "id": 2889075607,
    "baseUrl": "https://mydramanovel.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://mydramanovel.com/",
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
    "notes": "Behavioral port from IReader. Declarative teaser/search layout with tag-based cover parsing.",
    "pkgPath": "novel/src/en/mydramanovel_ireader.js"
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

  parseList(doc) {
    const list = [];
    doc.select(".td-ct-wrap a").forEach((item) => {
      const nameNode = item.selectFirst(".td-ct-item-name");
      const name = String(nameNode ? nameNode.text : item.text).trim();
      const href = item.getHref || "";
      if (name && href) list.push({ name, link: this.absolute(href), imageUrl: "" });
    });
    return list;
  }

  parseSearch(doc) {
    const list = [];
    doc.select(".td-image-container a").forEach((item) => {
      const coverNode = item.selectFirst("span");
      const href = item.getHref || "";
      if (!href) return;
      const name = String(item.text).trim() || "Unknown";
      const cover = coverNode ? coverNode.attr("data-img-url") : "";
      list.push({ name, link: this.absolute(href), imageUrl: cover });
    });
    return list;
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/novels/";
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return { list: this.parseList(doc), hasNextPage: false };
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    const url = this.source.baseUrl + "/page/" + page + "/?s=" + encodeURIComponent(query);
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return { list: this.parseSearch(doc), hasNextPage: page < 50 };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst(".tdb-title-text");
    const coverNode = doc.selectFirst(".td-module-thumb a span");
    const descNode = doc.selectFirst(".tdb_category_description p");
    const chapters = [];
    doc.select("h3.entry-title a").forEach((item) => {
      const href = item.getHref || "";
      if (!href) return;
      chapters.push({
        name: String(item.text).trim() || "Chapter",
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0"
      });
    });
    return {
      name: nameNode ? String(nameNode.text).trim() : "",
      link: url,
      imageUrl: coverNode ? coverNode.attr("data-img-url") : "",
      description: descNode ? String(descNode.text).trim() : "",
      author: "",
      genre: [],
      status: 5,
      chapters: chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst(".td-fix-index");
    return node ? node.outerHtml : "";
  }

  cleanHtmlContent(html) {
    const doc = new Document(String(html));
    return doc.select("p").map((node) => String(node.text).trim())
      .filter(Boolean).join("\n\n");
  }

  getFilterList() {
    return [
      { type_name: "TitleFilter", name: "Title", state: "" },
      { type_name: "SelectFilter", name: "Sort By", state: 0, values: [{ name: "Latest", value: "latest" }] }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
