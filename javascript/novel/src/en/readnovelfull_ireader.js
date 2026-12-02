const mangayomiSources = [
  {
    "name": "ReadNovelFull",
    "id": 607585773,
    "baseUrl": "https://readnovelfull.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://readnovelfull.com/",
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
    "notes": "Ported from IReader. data-novel-id archive endpoint with chapter sorting.",
    "pkgPath": "novel/src/en/readnovelfull_ireader.js"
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

  parseList(doc) {
    const list = [];
    doc.select(".novel-title").forEach((item) => {
      const linkNode = item.selectFirst("a");
      if (!linkNode) return;
      const href = linkNode.getHref || linkNode.attr("href") || "";
      const slug = String(href).replace(/\.html$/, "").split("/").pop();
      if (!slug) return;
      const row = item.closest ? item.closest(".row") : null;
      const coverNode = row ? row.selectFirst("img.cover") || row.selectFirst(".cover, img") : item.selectFirst("img.cover");
      list.push({
        name: String(linkNode.text || "").trim(),
        link: this.source.baseUrl + "/" + slug + ".html",
        imageUrl: coverNode ? coverNode.attr("src") || "" : ""
      });
    });
    const seen = {};
    return list.filter((item) => {
      if (seen[item.link]) return false;
      seen[item.link] = true;
      return true;
    });
  }

  async getPopular(page) {
    const slug = "/novel-list/latest-release-novel?page=" + page;
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc);
    return { list, hasNextPage: list.length > 0 };
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page, filters) {
    const names = ["Action", "Adult", "Adventure", "Comedy", "Drama", "Eastern", "Ecchi", "Fanfiction", "Fantasy", "Game", "Harem", "Historical", "Horror", "Isekai", "Martial arts", "Mature", "Mystery", "Psychological", "Romance", "School life", "Sci-fi", "Seinen", "Slice of life", "Supernatural", "Tragedy", "Wuxia", "Xianxia", "Xuanhuan"];
    let slug;
    if (query) {
      slug = "/novel-list/search?keyword=" + encodeURIComponent(query) + "&page=" + page;
    } else {
      const sortPaths = ["latest-release-novel", "hot-novel", "completed-novel", "most-popular-novel"];
      const sortIndex = filters && filters[1] ? filters[1].state : 0;
      const path = sortPaths[sortIndex] || sortPaths[0];
      const params = ["page=" + page];
      const genreIndex = filters && filters[2] ? filters[2].state : 0;
      if (genreIndex > 0 && names[genreIndex - 1]) {
        params.push("genre=" + encodeURIComponent(names[genreIndex - 1].toLowerCase().replace(/\s+/g, "-")));
      }
      slug = "/novel-list/" + path + "?" + params.join("&");
    }
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc);
    return { list, hasNextPage: list.length > 0 };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h3.title");
    const coverNode = doc.selectFirst(".book img");
    const descNode = doc.selectFirst(".desc-text");
    const authorNode = doc.selectFirst("[itemprop='author'] meta[itemprop='name']");
    const rawName = titleNode ? titleNode.text : "";
    const name = rawName && !/loading/i.test(rawName) ? rawName : "";

    const body = await this.requestText(url, this.getHeaders(url));
    const match = String(body).match(/data-novel-id="(\d+)"/);
    let chapterHtml = body;
    if (match) {
      const ajaxUrl = this.source.baseUrl + "/ajax/chapter-archive?novelId=" + match[1];
      try {
        chapterHtml = await this.requestText(ajaxUrl, this.getHeaders(ajaxUrl));
      } catch (error) {
        chapterHtml = body;
      }
    }
    const chapterDoc = new Document(chapterHtml);
    const chapters = [];
    chapterDoc.select("ul.list-chapter li a[href*='/chapter-']").forEach((item) => {
      const href = item.getHref || item.attr("href") || "";
      const numberMatch = href.match(/\/chapter-(\d+)-/);
      if (!numberMatch) return;
      const titleNode = item.selectFirst(".nchr-text");
      const chapterName = titleNode && titleNode.text ? titleNode.text.trim() : String(item.text || "").trim();
      if (!chapterName || /start reading/i.test(chapterName)) return;
      chapters.push({
        name: chapterName,
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0",
        order: parseInt(numberMatch[1], 10)
      });
    });
    chapters.sort((a, b) => a.order - b.order);
    chapters.forEach((chapter) => { delete chapter.order; });
    return {
      name,
      link: url,
      imageUrl: coverNode ? coverNode.attr("src") || "" : "",
      description: descNode ? descNode.text : "",
      author: authorNode ? authorNode.attr("content") || "" : "",
      genre: [],
      status: 5,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("#chr-content, .chr-c, .chapter-content, .content");
    if (!node) return "";
    const paragraphs = node.select("p").map((item) => item.text);
    return paragraphs.length ? paragraphs.map((text) => "<p>" + text + "</p>").join("\n") : "<p>" + node.text + "</p>";
  }

  cleanHtmlContent(html) {
    return String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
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
        values: ["Latest", "Popular", "Rating", "Name"].map((value) => ({ name: value, value }))
      },
      {
        type_name: "SelectFilter",
        name: "Genre",
        state: 0,
        values: ["All", "Action", "Adult", "Adventure", "Comedy", "Drama", "Eastern", "Ecchi", "Fanfiction", "Fantasy", "Game", "Harem", "Historical", "Horror", "Isekai", "Martial arts", "Mature", "Mystery", "Psychological", "Romance", "School life", "Sci-fi", "Seinen", "Slice of life", "Supernatural", "Tragedy", "Wuxia", "Xianxia", "Xuanhuan"].map((value) => ({ name: value, value }))
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
