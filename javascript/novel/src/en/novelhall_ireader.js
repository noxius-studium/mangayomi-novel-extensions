const mangayomiSources = [
  {
    "name": "NovelHall",
    "id": 1881223309,
    "baseUrl": "https://novelhall.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelhall.com/",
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
    "notes": "Behavioral port from IReader. all2022 pagination and table-based search results.",
    "pkgPath": "novel/src/en/novelhall_ireader.js"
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

  parseNovelList(doc) {
    const list = [];
    doc.select("li.btm").forEach((item) => {
      const name = String(item.text).trim();
      const linkNode = item.selectFirst("a[href]");
      if (!name || !linkNode) return;
      list.push({ name, link: this.absolute(linkNode.getHref), imageUrl: "" });
    });
    return list;
  }

  parseSearchResults(doc) {
    const list = [];
    doc.select("table tr").forEach((item) => {
      const cell = item.selectFirst("td:nth-child(2)");
      if (!cell) return;
      const linkNode = cell.selectFirst("a[href]");
      if (!linkNode) return;
      const name = String(cell.text).replace(/\t+/g, "").replace(/\n/g, " ").trim();
      if (!name) return;
      list.push({ name, link: this.absolute(linkNode.getHref), imageUrl: "" });
    });
    return list;
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/all2022-" + page + ".html";
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseNovelList(doc);
    return { list, hasNextPage: list.length > 0 };
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    const url = this.source.baseUrl + "/index.php?s=so&module=book&keyword=" + encodeURIComponent(query);
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return { list: this.parseSearchResults(doc), hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst(".book-info > h1");
    const coverNode = doc.selectFirst("meta[property=og:image]");
    const descNode = doc.selectFirst(".intro");
    const authorNode = doc.selectFirst(".total span:contains(Author)");
    const statusNode = doc.selectFirst(".total span:contains(Status)");
    let author = authorNode ? String(authorNode.text).replace("Author：", "").trim() : "";
    let statusText = statusNode ? String(statusNode.text).replace("Status：", "").replace("Active", "Ongoing").trim() : "";
    const genre = doc.select(".total a").map((node) => String(node.text).trim());
    const chapters = [];
    doc.select("#morelist ul > li").forEach((item) => {
      const linkNode = item.selectFirst("a[href]");
      if (!linkNode) return;
      const name = String(linkNode.text).trim();
      if (!name) return;
      chapters.push({ name, url: this.absolute(linkNode.getHref), scanlator: "", dateUpload: "0" });
    });
    return {
      name: nameNode ? String(nameNode.text).trim() : "",
      link: url,
      imageUrl: coverNode ? coverNode.attr("content") : "",
      description: descNode ? String(descNode.text).trim() : "",
      author: author,
      genre: genre,
      status: this.statusFromText(statusText),
      chapters: chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("#htmlContent");
    return node ? node.outerHtml : "";
  }

  cleanHtmlContent(html) {
    return String(html).split(/<br\s*\/?>\n?|<\/p>\n?|\n/i)
      .map((line) => line.replace(/<[^>]+>/g, "").trim())
      .filter(Boolean).join("\n");
  }

  getFilterList() {
    return [{ type_name: "TitleFilter", name: "Title", state: "" }];
  }

  getSourcePreferences() {
    return [];
  }
}
