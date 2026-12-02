const mangayomiSources = [
  {
    "name": "Scribblehub",
    "id": 3423071277,
    "baseUrl": "https://www.scribblehub.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.scribblehub.com/",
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
    "notes": "Ported from IReader. AJAX chapter list keyed by series id with retry.",
    "pkgPath": "novel/src/en/scribblehub_ireader.js"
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

  parseBoxes(doc) {
    const list = [];
    doc.select("div.search_main_box").forEach((item) => {
      const linkNode = item.selectFirst("div.search_title > a");
      if (!linkNode) return;
      const coverNode = item.selectFirst("div.search_img > img");
      list.push({
        name: String(linkNode.text || "").trim(),
        link: this.link(linkNode),
        imageUrl: coverNode ? this.absolute(coverNode.attr("src") || "") : ""
      });
    });
    return list;
  }

  async getPopular(page) {
    const slug = "/series-ranking/?sort=1&order=4&pg=" + page;
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseBoxes(doc);
    return { list, hasNextPage: list.length > 0 };
  }

  async getLatestUpdates(page) {
    const slug = "/?pg=" + page;
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = [];
    doc.select("tr.toc_w").forEach((item) => {
      const linkNode = item.selectFirst("a.fp_title");
      if (!linkNode) return;
      const coverNode = item.selectFirst("img");
      list.push({
        name: linkNode.attr("title") || String(linkNode.text || "").trim(),
        link: this.link(linkNode),
        imageUrl: coverNode ? this.absolute(coverNode.attr("src") || "") : ""
      });
    });
    return { list, hasNextPage: list.length > 0 };
  }

  async search(query, page) {
    if (page > 1) return { list: [], hasNextPage: false };
    const slug = "/?s=" + encodeURIComponent(query || "") + "&post_type=fictionposts";
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseBoxes(doc);
    return { list, hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst("div.fic_title");
    const coverNode = doc.selectFirst("div.fic_image > img");
    const descNode = doc.selectFirst("div.wi_fic_desc");
    const authorNode = doc.selectFirst("span.auth_name_fic");
    const statusNode = doc.selectFirst("span.rnd_stats");
    const statusText = statusNode ? statusNode.text : "";
    const status = /ongoing/i.test(statusText) ? 0 : /complete/i.test(statusText) ? 1 : 5;
    const genre = doc.select("span.wi_fic_genre span").map((item) => item.text);

    const bookId = String(url).split("/series/").pop().replace(/\/$/, "").split("/")[0];
    const ajaxUrl = "https://www.scribblehub.com/wp-admin/admin-ajax.php";
    const form = "action=wi_getreleases_pagination&pagenum=-1&mypostid=" + encodeURIComponent(bookId);
    let chapterDoc = doc;
    try {
      const html = await this.requestPostText(ajaxUrl, this.getHeaders(ajaxUrl), form);
      if (html && String(html).trim()) chapterDoc = new Document(html);
    } catch (error) {
      chapterDoc = doc;
    }
    const chapters = [];
    chapterDoc.select("ol.toc_ol li a").forEach((item) => {
      const href = item.getHref || item.attr("href") || "";
      if (!href) return;
      chapters.push({
        name: String(item.text || "").trim() || "Chapter",
        url: this.absolute(href),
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
      author: authorNode ? authorNode.text : "",
      genre,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("div.chapter-title");
    const paragraphs = doc.select("div.chp_raw p").map((item) => "<p>" + item.text + "</p>");
    return (titleNode ? "<p>" + titleNode.text + "</p>\n" : "") + paragraphs.join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/\n{2,}/g, "\n");
  }

  getFilterList() {
    return [
      { type_name: "TitleFilter", name: "Title", state: "" },
      {
        type_name: "SelectFilter",
        name: "Sort By:",
        state: 0,
        values: [{ name: "Popular", value: "popular" }, { name: "Latest", value: "latest" }]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
