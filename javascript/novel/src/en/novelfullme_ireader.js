const mangayomiSources = [
  {
    "name": "NovelFullMe",
    "id": 3930550235,
    "baseUrl": "https://novelfull.me",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelfull.me/",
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
    "notes": "Behavioral port from IReader. NovelBuddy-style listing with /api/novels chapter fragment.",
    "pkgPath": "novel/src/en/novelfullme_ireader.js"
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
    doc.select(".book-item").forEach((item) => {
      const linkNode = item.selectFirst(".title a[href]") || item.selectFirst("a[href]");
      if (!linkNode) return;
      const imgNode = item.selectFirst("img[data-src]") || item.selectFirst("img");
      let cover = imgNode ? (imgNode.attr("data-src") || imgNode.attr("src") || "") : "";
      if (cover.startsWith("//")) cover = "https:" + cover;
      list.push({
        name: String(linkNode.attr("title") || linkNode.text).trim(),
        link: this.absolute(linkNode.getHref),
        imageUrl: cover
      });
    });
    return list;
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/popular?page=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseList(doc);
    let next = false;
    const paginator = doc.selectFirst(".paginator");
    if (paginator) {
      const links = paginator.select("a");
      const last = links[links.length - 1];
      next = !!(last && !String(last.className || "").includes("active"));
    }
    return { list, hasNextPage: next && list.length > 0 };
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    const url = this.source.baseUrl + "/search?q=" + encodeURIComponent(query);
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return { list: this.parseList(doc), hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst(".name h1");
    const coverNode = doc.selectFirst(".img-cover img");
    let cover = coverNode ? (coverNode.attr("data-src") || coverNode.attr("src") || "") : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    const descNode = doc.selectFirst(".section-body p.content") || doc.selectFirst(".summary .content");
    const authorNode = doc.selectFirst("p:contains(Author) a span");
    const statusNode = doc.selectFirst("p:contains(Status) a span");
    const genre = doc.select("p:contains(Genres) a").map((node) => String(node.text).trim());
    const api = url.replace(/\/$/, "").replace(this.source.baseUrl, "https://novelfull.me/api/novels") + "/chapters?source=detail";
    const chapterDoc = await this.requestDoc(api, this.getHeaders(api));
    const chapters = [];
    chapterDoc.select("li").forEach((item) => {
      const titleNode = item.selectFirst(".chapter-title");
      const linkNode = item.selectFirst("a[href]");
      if (!titleNode || !linkNode) return;
      chapters.push({
        name: String(titleNode.text).trim(),
        url: this.absolute(linkNode.getHref),
        scanlator: "",
        dateUpload: "0"
      });
    });
    return {
      name: nameNode ? String(nameNode.text).trim() : "",
      link: url,
      imageUrl: cover,
      description: descNode ? String(descNode.text).trim() : "",
      author: authorNode ? String(authorNode.text).trim() : "",
      genre: genre,
      status: this.statusFromText(statusNode ? statusNode.text : ""),
      chapters: chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst(".chapter__content") || doc.selectFirst("#chapter");
    return node ? node.outerHtml : "";
  }

  cleanHtmlContent(html) {
    const doc = new Document(String(html));
    const paras = doc.select("p").map((node) => String(node.text).trim()).filter(Boolean);
    return paras.length ? paras.join("\n\n") : "";
  }

  getFilterList() {
    return [{ type_name: "TitleFilter", name: "Title", state: "" }];
  }

  getSourcePreferences() {
    return [];
  }
}
