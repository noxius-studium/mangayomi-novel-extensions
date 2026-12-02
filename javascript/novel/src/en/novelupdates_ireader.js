const mangayomiSources = [
  {
    "name": "NovelUpdates",
    "id": 1864802294,
    "baseUrl": "https://www.novelupdates.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.novelupdates.com/",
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
    "notes": "Ported from IReader. AJAX chapter list via mypostid with exponential-backoff retry.",
    "pkgPath": "novel/src/en/novelupdates_ireader.js"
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

  async listings(kind, page, query) {
    const slug = kind === "search"
      ? "/page/" + page + "/?s=" + encodeURIComponent(query || "") + "&post_type=seriesplans"
      : "/series-ranking/?rank=week&pg=" + page;
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = [];
    doc.select("div.search_main_box_nu").forEach((item) => {
      const node = item.selectFirst(".search_title > a");
      if (!node) return;
      const name = String(node.text || "").trim();
      const coverNode = item.selectFirst("img");
      const imageUrl = coverNode ? this.absolute(coverNode.attr("src") || coverNode.attr("data-src") || "") : "";
      if (name) list.push({ name, link: this.link(node), imageUrl });
    });
    const next = doc.selectFirst("div > div.l-content > div.digg_pagination > a.next_page");
    return { list, hasNextPage: list.length > 0 && !!next };
  }

  async getPopular(page) {
    return await this.listings("popular", page);
  }

  async getLatestUpdates(page) {
    return await this.listings("popular", page);
  }

  async search(query, page) {
    return await this.listings("search", page, query);
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst(".seriestitlenu");
    const coverNode = doc.selectFirst(".seriesimg > img");
    const descNode = doc.selectFirst("#editdescription p");
    const authorNode = doc.selectFirst("#showauthors #authtag");
    const statusNode = doc.selectFirst("#editstatus");
    const status = /complete/i.test(statusNode ? statusNode.text : "") ? 1 : 0;
    let cover = coverNode ? coverNode.attr("src") || "" : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    const genre = doc.select("#seriesgenre a").map((item) => item.text);

    const idNode = doc.selectFirst("#mypostid");
    const bookId = idNode ? idNode.attr("value") || "" : "";
    let chapterDoc = doc;
    if (bookId) {
      const api = "https://www.novelupdates.com/wp-admin/admin-ajax.php";
      const form = "action=nd_getchapters&mygrr=0&mypostid=" + encodeURIComponent(bookId);
      chapterDoc = new Document(await this.requestPostText(api, this.getHeaders(api), form));
    }
    const chapters = [];
    chapterDoc.select("li.sp_li_chp").forEach((item) => {
      const linkNode = item.selectFirst("a:nth-child(2)") || item.selectFirst("a");
      if (!linkNode) return;
      const href = linkNode.getHref || linkNode.attr("href") || "";
      const chapterUrl = href.startsWith("//") ? "https:" + href : this.absolute(href);
      chapters.push({
        name: String(linkNode.text || item.text || "").trim(),
        url: chapterUrl,
        scanlator: "",
        dateUpload: "0"
      });
    });
    chapters.reverse();
    return {
      name: nameNode ? nameNode.text : "",
      link: url,
      imageUrl: cover,
      description: descNode ? descNode.text : "",
      author: authorNode ? authorNode.text : "",
      genre,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return doc.select("p").map((item) => "<p>" + item.text + "</p>").join("\n");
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
