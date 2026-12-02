const mangayomiSources = [
  {
    "name": "PandaNovel",
    "id": 3665809290,
    "baseUrl": "https://www.panda-novel.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.panda-novel.com/",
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
    "notes": "Ported from IReader. Cloudflare challenge detection and chapters subpage.",
    "pkgPath": "novel/src/en/pandanovel_ireader.js"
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

  async browse(page) {
    const slug = "/browsenovel/all/all/all/all/" + page;
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = [];
    doc.select(".novel-ul .novel-li").forEach((item) => {
      const coverNode = item.selectFirst("i");
      const linkNode = item.selectFirst("a");
      if (!coverNode || !linkNode) return;
      const name = coverNode.attr("title") || String(linkNode.text || "").trim();
      if (!name) return;
      list.push({
        name,
        link: this.link(linkNode),
        imageUrl: coverNode.attr("data-src") || ""
      });
    });
    const pagination = doc.selectFirst("#pagination > ul > li:nth-child(7) > span");
    const more = !!pagination && String(pagination.text || "").includes("...");
    return { list, hasNextPage: more && list.length > 0 };
  }

  async getPopular(page) {
    return await this.browse(page);
  }

  async getLatestUpdates(page) {
    return await this.browse(page);
  }

  async search(query, page) {
    const result = await this.browse(page);
    const needle = String(query || "").toLowerCase();
    if (!needle) return result;
    return {
      list: result.list.filter((item) => item.name.toLowerCase().includes(needle)),
      hasNextPage: false
    };
  }

  async getDetail(url) {
    const html = await this.requestText(url, this.getHeaders(url));
    if (String(html).includes("challenges.cloudflare.com")) {
      throw new Error("Cloudflare protection detected, use Webview to fetch chapters");
    }
    const doc = new Document(html);
    const nameNode = doc.selectFirst(".novel-desc h1");
    const coverNode = doc.selectFirst(".header-content > .novel-cover > i");
    const authorNode = doc.selectFirst(".icon-user + a");
    const descNode = doc.selectFirst("#detailsApp > div:nth-child(4) p");
    const statusNode = doc.selectFirst(".novel-attr li:last-child strong");
    const statusText = statusNode ? statusNode.text : "";
    const status = statusText === "Ongoing" ? 0 : statusText === "Completed" ? 1 : 5;
    const genre = doc.select(".tags-list a").map((item) => item.text);

    const chapterUrl = url.replace(/\/$/, "") + "/chapters";
    const chapterHtml = await this.requestText(chapterUrl, this.getHeaders(chapterUrl));
    if (String(chapterHtml).includes("challenges.cloudflare.com")) {
      throw new Error("Cloudflare protection detected, use Webview to fetch chapters");
    }
    const chapterDoc = new Document(chapterHtml);
    const chapters = [];
    chapterDoc.select(".chapter-list > ul:first-child li").forEach((item) => {
      const nameNode = item.selectFirst("span");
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
      imageUrl: coverNode ? coverNode.attr("data-src") || "" : "",
      description: descNode ? descNode.text : "",
      author: authorNode ? authorNode.text : "",
      genre,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const html = await this.requestText(url, this.getHeaders(url));
    if (String(html).includes("challenges.cloudflare.com")) {
      return "<div id=\"novelArticle2\"><p>Cloudflare issue: complete the challenge or open in Webview.</p></div>";
    }
    const doc = new Document(html);
    return doc.select("#novelArticle2 > p").map((item) => "<p>" + item.text + "</p>").join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/\n{2,}/g, "\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
