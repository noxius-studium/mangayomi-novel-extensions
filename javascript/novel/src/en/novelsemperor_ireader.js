const mangayomiSources = [
  {
    "name": "NovelsEmperor",
    "id": 3482126937,
    "baseUrl": "https://novelsemperor.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelsemperor.com/",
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
    "notes": "Behavioral port from IReader. Tailwind card listings and chapter-content cleanup.",
    "pkgPath": "novel/src/en/novelsemperor_ireader.js"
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
    doc.select(".rounded-lg a[href]").forEach((item) => {
      const titleNode = item.selectFirst("h2");
      const href = item.getHref || "";
      if (!href) return;
      const imgNode = item.selectFirst("img");
      list.push({
        name: titleNode ? String(titleNode.text).trim() : "",
        link: this.absolute(href),
        imageUrl: imgNode ? imgNode.attr("src") : ""
      });
    });
    return list;
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/series?page=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseList(doc);
    return { list, hasNextPage: list.length > 0 };
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    const url = this.source.baseUrl + "/series?title=" + encodeURIComponent(query) + "&type=&status=";
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return { list: this.parseList(doc), hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst("div:nth-child(2) > div:nth-child(3) > h2");
    const coverNode = doc.selectFirst(".rounded-lg .relative img.object-cover");
    const descNode = doc.selectFirst("#description");
    const authorNode = doc.selectFirst("p:nth-child(4) > span.capitalize");
    const statusNode = doc.selectFirst("p:nth-child(1) > span.capitalize");
    const genre = doc.select("p:nth-child(2) > span.capitalize").map((node) => String(node.text).trim());
    const chapters = [];
    doc.select("#chapters-list a[href]").forEach((item) => {
      const href = item.getHref || "";
      if (!href) return;
      const nameNode = item.selectFirst("div.flex.gap-2 > span");
      chapters.push({
        name: nameNode ? String(nameNode.text).trim() : String(item.text).trim(),
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0"
      });
    });
    return {
      name: nameNode ? String(nameNode.text).trim() : "",
      link: url,
      imageUrl: coverNode ? coverNode.attr("src") : "",
      description: descNode ? String(descNode.text).trim() : "",
      author: authorNode ? String(authorNode.text).trim() : "",
      genre: genre,
      status: this.statusFromText(statusNode ? statusNode.text : ""),
      chapters: chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst(".chap-content");
    return node ? node.outerHtml : "";
  }

  cleanHtmlContent(html) {
    let value = String(html);
    if (value.includes("</div>")) value = value.slice(value.indexOf("</div>") + 6);
    if (value.includes("</div>")) value = value.slice(value.indexOf("</div>") + 6);
    const marker = value.indexOf('<div class="');
    if (marker >= 0) value = value.slice(0, marker);
    return value.split(/<br\s*\/?>/i)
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
