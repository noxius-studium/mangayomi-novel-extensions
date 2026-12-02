const mangayomiSources = [
{
  "name": "KDTNovels",
  "id": 317539274,
  "baseUrl": "https://kdtnovels.com",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://kdtnovels.com/",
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
  "notes": "Ported from IReader. wp-manga listing, AJAX chapter list, retry logic.",
  "pkgPath": "novel/src/en/kdtnovels_ireader.js"
}
];

// Mangayomi extensions are standalone scripts, so retry helpers live here.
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

  async requestDoc(url, headers) {
    return new Document(await this.requestText(url, headers));
  }

  absolute(href) {
    if (!href) return "";
    if (href.startsWith("http")) return href;
    if (href.startsWith("//")) return "https:" + href;
    return this.source.baseUrl + (href.startsWith("/") ? href : "/" + href);
  }

  async requestPost(url, body, headers) {
    return await cfRetry(async () => {
      const response = await this.client.post(url, headers || this.getHeaders(url), body);
      if (!response || response.statusCode !== 200) {
        throw new Error("HTTP " + (response ? response.statusCode : "none") + " for " + url);
      }
      return response.body;
    }, 3, 700);
  }

  async requestJson(url, headers, body) {
    const text = body === undefined
      ? await this.requestText(url, headers)
      : await this.requestPost(url, body, headers);
    return JSON.parse(text);
  }

  nextPage(doc) {
    const links = doc.select("a");
    for (let i = 0; i < links.length; i++) {
      const text = String(links[i].text || "").trim();
      if (/next|›|»/i.test(text)) return true;
    }
    return false;
  }

  parseList(doc) {
    const list = [];
    doc.select("div.c-tabs-item__content").forEach((item) => {
      const titleLink = item.selectFirst("div.post-title > h3 > a[href]");
      if (!titleLink) return;
      const name = String(titleLink.text || "").trim();
      const href = titleLink.getHref || titleLink.attr("href");
      if (!name || !href) return;
      const img = item.selectFirst("div.tab-thumb img");
      let imageUrl = img ? img.attr("data-src") || img.attr("src") : "";
      if (imageUrl.startsWith("//")) imageUrl = "https:" + imageUrl;
      list.push({ name, link: this.absolute(href), imageUrl });
    });
    return { list, hasNextPage: doc.select(".nav-previous").length > 0 };
  }

  async getPopular(page) {
    const p = Number(page) || 1;
    const url = this.source.baseUrl + "/page/" + p + "/?s&post_type=wp-manga&m_orderby=views";
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getLatestUpdates(page) {
    const p = Number(page) || 1;
    const url = this.source.baseUrl + "/page/" + p + "/?s&post_type=wp-manga&m_orderby=latest";
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async search(query, page) {
    const p = Number(page) || 1;
    const q = String(query || "").trim().replace(/\s+/g, "+");
    const url = this.source.baseUrl + "/page/" + p + "/?s=" + q + "&post_type=wp-manga";
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst(".manga-title");
    const coverNode = doc.selectFirst("div.summary_image img");
    let cover = coverNode ? coverNode.attr("data-src") || coverNode.attr("src") : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    if (cover && !cover.startsWith("http")) cover = this.absolute(cover);
    const genres = doc.select("div.genres-content a").map((a) => String(a.text || "").trim()).filter(Boolean);
    const description = doc.select("div.manga-excerpt p")
      .map((p) => String(p.text || "").trim()).filter(Boolean).join("\n\n");
    const statusNode = doc.selectFirst("div.manga-status span:nth-child(2)");
    const statusText = statusNode ? statusNode.text : "";
    let status = 5;
    if (/ongoing/i.test(statusText)) status = 0;
    else if (/completed/i.test(statusText)) status = 1;
    const chapters = [];
    let chapterHtml = "";
    try {
      chapterHtml = await this.requestPost(url.replace(/\/$/, "") + "/ajax/chapters/", "", this.getHeaders(url));
    } catch (error) {
      chapterHtml = doc.outerHtml || "";
    }
    const chapterDoc = new Document(chapterHtml);
    chapterDoc.select("li.free-chap").forEach((item) => {
      const a = item.selectFirst("a[href]");
      if (!a) return;
      const href = a.getHref || a.attr("href");
      if (!href) return;
      const dateNode = item.selectFirst("span.chapter-release-date");
      const rawDate = dateNode ? String(dateNode.text || "").trim() : "";
      const stamp = rawDate ? Date.parse(rawDate) : 0;
      chapters.push({
        name: String(a.text || "").trim(),
        url: this.absolute(href),
        scanlator: "",
        dateUpload: String(isNaN(stamp) ? 0 : stamp)
      });
    });
    chapters.reverse();
    return {
      name: titleNode ? String(titleNode.text || "").trim() : "",
      link: url,
      imageUrl: cover,
      description,
      author: "",
      genre: genres,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const content = doc.selectFirst("div.reading-content");
    return content ? content.outerHtml : "";
  }

  cleanHtmlContent(html) {
    return String(html).split("\n")
      .filter((line) => !line.includes("google_translate_element") && !line.includes("chapter-link"))
      .join("\n");
  }

  getFilterList() {
    return [
      { type_name: "GroupFilter", name: "Title", state: [] },
      {
        type_name: "SelectFilter",
        name: "Order by",
        state: 0,
        values: [{ name: "Views", value: "views" }, { name: "Latest", value: "latest" }]
      }
    ];
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("google_translate_element") && !line.includes("listen-chapter"))
      .join("\n");
  }

  getSourcePreferences() {
    return [];
  }
}
