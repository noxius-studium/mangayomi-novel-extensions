const mangayomiSources = [
  {
    "name": "ReadMtl",
    "id": 1570252839,
    "baseUrl": "https://readmtl.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://readmtl.com/",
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
    "notes": "Ported from IReader. AJAX chapter POST with relative/absolute date parsing.",
    "pkgPath": "novel/src/en/readmtl_ireader.js"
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
      "Cache-Control": "max-age=0",
      "User-Agent": "Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0.4430.91 Mobile Safari/537.36"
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

  parseList(doc, selector, search) {
    const list = [];
    doc.select(selector).forEach((item) => {
      const nameSelector = search ? "div.post-title h3.h4 a" : "h3.h5 a";
      const linkNode = item.selectFirst(nameSelector);
      if (!linkNode) return;
      const coverNode = item.selectFirst("img");
      list.push({
        name: String(linkNode.text || "").trim(),
        link: this.link(linkNode),
        imageUrl: coverNode ? coverNode.attr("data-src") || coverNode.attr("src") || "" : ""
      });
    });
    return list;
  }

  async getPopular(page) {
    const slug = "/novel/page/" + page + "/?m_orderby=views";
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc, "div.page-item-detail", false);
    return { list, hasNextPage: list.length > 0 && !!doc.selectFirst("div.nav-previous > a") };
  }

  async getLatestUpdates(page) {
    const slug = "/novel/page/" + page + "/";
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc, "div.page-item-detail", false);
    return { list, hasNextPage: list.length > 0 && !!doc.selectFirst("div.nav-previous > a") };
  }

  async search(query, page) {
    const slug = "/?s=" + encodeURIComponent(query || "") + "&post_type=wp-manga&op=&author=&artist=&release=&adult=";
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc, "div.c-tabs-item__content", true);
    return { list, hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("div.post-title > h1");
    const coverNode = doc.selectFirst("div.summary_image a img");
    const authorNode = doc.selectFirst("div.author-content > a");
    const statusNode = doc.selectFirst("div.post-status div.summary-content");
    const statusText = statusNode ? statusNode.text : "";
    const status = statusText.includes("OnGoing") ? 0 : statusText.includes("Completed") ? 1 : 5;
    const description = doc.select("div.description-summary div.summary__content p").map((item) => item.text).join("\n\n");
    const genre = doc.select("div.genres-content a").map((item) => item.text);
    const linkNode = doc.selectFirst("div.cur div.wp a:nth-child(5)");
    const detailUrl = linkNode ? this.link(linkNode) : url;

    const chapterUrl = detailUrl.replace(/\/$/, "") + "/ajax/chapters/";
    let chapterDoc = doc;
    try {
      chapterDoc = new Document(await this.requestPostText(chapterUrl, this.getHeaders(chapterUrl), ""));
    } catch (error) {
      chapterDoc = doc;
    }
    const chapters = [];
    chapterDoc.select("li.wp-manga-chapter").forEach((item) => {
      const linkNode = item.selectFirst("a");
      if (!linkNode) return;
      const dateNode = item.selectFirst("i");
      chapters.push({
        name: String(linkNode.text || "").trim(),
        url: this.link(linkNode),
        scanlator: "",
        dateUpload: dateNode ? this.parseDate(dateNode.text) : "0"
      });
    });
    if (!chapters.length) {
      doc.select("li.wp-manga-chapter").forEach((item) => {
        const linkNode = item.selectFirst("a");
        if (!linkNode) return;
        chapters.push({
          name: String(linkNode.text || "").trim(),
          url: this.link(linkNode),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }
    chapters.reverse();
    return {
      name: titleNode ? titleNode.text : "",
      link: detailUrl,
      imageUrl: coverNode ? coverNode.attr("data-src") || coverNode.attr("src") || "" : "",
      description,
      author: authorNode ? authorNode.attr("title") || authorNode.text : "",
      genre,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const headings = doc.select("div.read-container .reading-content h3").map((item) => item.text);
    const paragraphs = doc.select("div.read-container .reading-content p").map((item) => item.text);
    return headings.concat(paragraphs).map((text) => "<p>" + text + "</p>").join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .replace(/Read latest Chapters at Wuxia World \. Site Only/gi, "")
      .replace(/Come and read on our website wuxia worldsite\. Thanks/gi, "")
      .replace(/>\s+</g, ">\n<")
      .replace(/\n{2,}/g, "\n");
  }

  getFilterList() {
    return [
      { type_name: "TitleFilter", name: "Title", state: "" },
      {
        type_name: "SelectFilter",
        name: "Sort By:",
        state: 0,
        values: [{ name: "Latest", value: "latest" }, { name: "Popular", value: "popular" }]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
