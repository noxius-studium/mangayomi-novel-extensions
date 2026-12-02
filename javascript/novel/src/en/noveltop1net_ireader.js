const mangayomiSources = [
  {
    "name": "NovelTop1Net",
    "id": 958285229,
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
    "notes": "Behavioral port from IReader. NovelBin reskin with chapter-archive endpoint.",
    "pkgPath": "novel/src/en/noveltop1net_ireader.js"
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
    doc.select('div[class="list list-novel col-xs-12"] > div[class="row"]').forEach((item) => {
      const linkNode = item.selectFirst('h3[class="novel-title"] > a');
      if (!linkNode) return;
      const href = linkNode.getHref || linkNode.attr("href") || "";
      const imgNode = item.selectFirst('img[class="cover"]');
      let cover = imgNode ? (imgNode.attr("src") || "") : "";
      cover = cover.replace("/novel_200_89/", "/novel/");
      if (cover.startsWith("//")) cover = "https:" + cover;
      list.push({
        name: String(linkNode.attr("title") || linkNode.text).trim(),
        link: this.absolute(href),
        imageUrl: cover
      });
    });
    return list;
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/sort/top-view-novel?page=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseList(doc);
    return { list, hasNextPage: list.length > 0 && page < 100 };
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    const url = this.source.baseUrl + "/search?keyword=" + encodeURIComponent(query);
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseList(doc);
    return { list, hasNextPage: list.length > 0 && page < 100 };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst('meta[property="og:novel:novel_name"]');
    const coverNode = doc.selectFirst('meta[itemprop="image"]');
    const descNode = doc.selectFirst(".desc-text");
    const authorNode = doc.selectFirst('meta[property="og:novel:author"]');
    const categoryNode = doc.selectFirst('meta[property="og:novel:genre"]');
    const statusNode = doc.selectFirst('meta[property="og:novel:status"]');
    const genre = categoryNode ? String(categoryNode.attr("content") || "").split(",").map((s) => s.trim()).filter(Boolean) : [];
    const novelIdNode = doc.selectFirst("div[data-novel-id]");
    const novelId = novelIdNode ? novelIdNode.attr("data-novel-id") : "";
    const chapters = [];
    if (novelId) {
      const archiveUrl = this.source.baseUrl + "/ajax/chapter-archive?novelId=" + novelId;
      const chapterDoc = await this.requestDoc(archiveUrl, this.getHeaders(archiveUrl));
      chapterDoc.select('div[class="panel-body"] li > a[href]').forEach((item) => {
        const href = item.getHref || item.attr("href") || "";
        if (!href) return;
        chapters.push({
          name: String(item.attr("title") || item.text).trim(),
          url: this.absolute(href),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }
    chapters.reverse();
    return {
      name: nameNode ? nameNode.attr("content") : "",
      link: url,
      imageUrl: coverNode ? coverNode.attr("content") : "",
      description: descNode ? String(descNode.text).trim() : "",
      author: authorNode ? authorNode.attr("content") : "",
      genre: genre,
      status: this.statusFromText(statusNode ? statusNode.attr("content") : ""),
      chapters: chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("#chr-content");
    return node ? node.outerHtml : "";
  }

  cleanHtmlContent(html) {
    const doc = new Document(String(html));
    return doc.select("#chr-content p").map((node) => String(node.text).trim())
      .filter(Boolean).join("\n\n");
  }

  getFilterList() {
    return [{ type_name: "TitleFilter", name: "Title", state: "" }];
  }

  getSourcePreferences() {
    return [];
  }
}
