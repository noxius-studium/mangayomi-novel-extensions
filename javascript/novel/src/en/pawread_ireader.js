const mangayomiSources = [
  {
    "name": "Pawread",
    "id": 3996453172,
    "baseUrl": "https://m.pawread.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://m.pawread.com/",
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
    "notes": "Ported from IReader. onclick-derived chapter links and bounded latest pagination.",
    "pkgPath": "novel/src/en/pawread_ireader.js"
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

  parseList(doc, selector, nameSelector) {
    const list = [];
    doc.select(selector).forEach((item) => {
      const linkNode = item.selectFirst(nameSelector);
      if (!linkNode) return;
      const name = linkNode.attr("title") || String(linkNode.text || "").trim();
      const coverNode = item.selectFirst("a img");
      const imageUrl = coverNode ? this.absolute(coverNode.attr("src") || "") : "";
      if (name) list.push({ name, link: this.link(linkNode), imageUrl });
    });
    return list;
  }

  async getPopular(page) {
    const slug = "/list_" + Math.min(page, 20) + "/";
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc, ".list-comic", "a.txtA");
    return { list, hasNextPage: list.length > 0 && page < 20 };
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    if (page > 1) return { list: [], hasNextPage: false };
    const slug = "/search/?keywords=" + encodeURIComponent(query || "");
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc, ".UpdateList .itemBox", "a.title");
    return { list, hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst("#comicName");
    const coverNode = doc.selectFirst("#Cover img");
    const descNode = doc.selectFirst("#full-des");
    const chapters = [];
    doc.select(".filtr-item .item-box").forEach((item) => {
      const nameNode = item.selectFirst("span:first-child");
      const onclickNode = item.selectFirst("span:nth-child(2)");
      if (!nameNode || !onclickNode) return;
      const attr = onclickNode.attr("onclick") || String(onclickNode.text || "");
      const match = String(attr).match(/'([^']+)'/);
      if (!match) return;
      chapters.push({
        name: String(nameNode.text || "").trim(),
        url: this.absolute(match[1]),
        scanlator: "",
        dateUpload: "0"
      });
    });
    chapters.reverse();
    return {
      name: nameNode ? nameNode.text : "",
      link: url,
      imageUrl: coverNode ? this.absolute(coverNode.attr("src") || "") : "",
      description: descNode ? descNode.text : "",
      author: "",
      genre: [],
      status: 5,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return doc.select(".content p").map((item) => "<p>" + item.text + "</p>").join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/>\s+</g, ">\n<")
      .replace(/\n{2,}/g, "\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
