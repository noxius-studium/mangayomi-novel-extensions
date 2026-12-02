const mangayomiSources = [
  {
    "name": "StorySeedling",
    "id": 232578548,
    "baseUrl": "https://storyseedling.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://storyseedling.com/",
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
    "notes": "Ported from IReader StorySeedling.kt: AJAX browse/series_toc endpoints, nonce-protected content POST and character-offset decoding.",
    "pkgPath": "novel/src/en/storyseedling_ireader.js"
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
    this.nonce = null;
  }

  getPreference(key) {
    return new SharedPreferences().get(key);
  }

  getHeaders(url) {
    return {
      Referer: this.source.baseUrl,
      Origin: this.source.baseUrl,
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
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

  async requestPost(url, headers, body) {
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

  statusFromText(raw) {
    const text = String(raw || "").trim().toLowerCase();
    if (text === "ongoing") return 0;
    if (text === "completed") return 1;
    return 5;
  }

  orderBy(index) {
    if (index === 1) return "popular";
    if (index === 2) return "alphabetical";
    return "recent";
  }

  async fetchNovels(page, search, order) {
    const browseUrl = this.source.baseUrl + "/browse";
    const browseDoc = await this.requestDoc(browseUrl, this.getHeaders(browseUrl));
    const xDataNode = browseDoc.selectFirst("div[ax-load][x-data]");
    const xData = xDataNode ? (xDataNode.attr("x-data") || "") : "";
    const postValue = xData.replace("browse('", "").replace("')", "").trim();

    const headers = Object.assign({}, this.getHeaders(browseUrl), {
      Referer: browseUrl,
      "Content-Type": "application/x-www-form-urlencoded"
    });
    const response = await this.requestPost(this.source.baseUrl + "/ajax", headers, {
      search: search,
      orderBy: order,
      curpage: String(page),
      post: postValue,
      action: "fetch_browse"
    });

    let parsed;
    try {
      parsed = JSON.parse(response);
    } catch (error) {
      return { list: [], hasNextPage: false };
    }
    const posts = parsed && parsed.data && Array.isArray(parsed.data.posts) ? parsed.data.posts : [];
    const list = posts
      .filter((post) => post && post.title && post.permalink)
      .map((post) => ({
        name: post.title,
        link: this.absolute(post.permalink),
        imageUrl: post.thumbnail || ""
      }));
    return { list, hasNextPage: posts.length >= 20 };
  }

  async getPopular(page) {
    return await this.fetchNovels(page, "", "recent");
  }

  async getLatestUpdates(page) {
    return await this.fetchNovels(page, "", "recent");
  }

  async search(query, page, filters) {
    return await this.fetchNovels(page, String(query || ""), "recent");
  }

  parseChaptersFromHtml(document) {
    return document
      .select("div.grid.w-full.grid-cols-1.gap-4 a, div.grid.grid-cols-1.gap-4 a")
      .map((element) => {
        const href = element.getHref || element.attr("href") || "";
        if (!href) return null;
        const titleNode = element.selectFirst(".truncate");
        return {
          name: titleNode && titleNode.text.trim() ? titleNode.text.trim() : "Chapter",
          url: this.absolute(href),
          scanlator: "",
          dateUpload: "0"
        };
      })
      .filter(Boolean);
  }

  decodeContent(text) {
    const cleaned = String(text || "").replace(/cls[a-f0-9]+/g, "");
    let out = "";
    for (let i = 0; i < cleaned.length; i++) {
      const char = cleaned.charAt(i);
      const code = char.charCodeAt(0);
      const offset = code > 12123 ? 12027 : 12033;
      const decoded = code - offset;
      out += decoded >= 32 && decoded <= 126 ? String.fromCharCode(decoded) : char;
    }
    return out;
  }

  async updateNonce(chapterUrl) {
    const doc = await this.requestDoc(chapterUrl, this.getHeaders(chapterUrl));
    const node = doc.selectFirst("div.mb-4:has(h1.text-xl) > div");
    const xData = node ? (node.attr("x-data") || "") : "";
    const match = xData.match(/loadChapter\('.+?', '(.+?)'\)/);
    this.nonce = match ? match[1] : "";
  }

  async getChapterList(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst(".bg-accent div[ax-load][x-data]");
    const xData = node ? (node.attr("x-data") || "") : "";
    const parts = xData.split("'");
    if (parts.length < 4) return this.parseChaptersFromHtml(doc);
    const novelId = parts[1] || "";
    const novelN = parts[3] || "";
    if (!novelId || !novelN) return this.parseChaptersFromHtml(doc);

    const headers = Object.assign({}, this.getHeaders(url), {
      Referer: url,
      "Content-Type": "application/x-www-form-urlencoded"
    });
    const response = await this.requestPost(this.source.baseUrl + "/ajax", headers, {
      post: novelN,
      id: novelId,
      action: "series_toc"
    });
    let parsed;
    try {
      parsed = JSON.parse(response);
    } catch (error) {
      return this.parseChaptersFromHtml(doc);
    }
    const data = parsed && Array.isArray(parsed.data) ? parsed.data : [];
    if (!data.length) return this.parseChaptersFromHtml(doc);
    return data
      .filter((item) => item && item.url)
      .map((item) => ({
        name: item.title || "Chapter",
        url: this.absolute(item.url),
        scanlator: "",
        dateUpload: "0"
      }));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h1");
    const name = titleNode ? titleNode.text.trim() : "";

    const coverNode = doc.selectFirst("img[x-ref=art].w-full.rounded.shadow-md");
    let cover = coverNode ? (coverNode.attr("src") || "") : "";
    if (cover && !cover.startsWith("http")) cover = this.absolute(cover);

    const authorNode = doc.selectFirst("div.mb-1 a");
    const author = authorNode ? authorNode.text.trim() : "";

    const genre = doc
      .select("section[x-data*=tab].relative > div > div > div.flex.flex-wrap > a")
      .map((node) => node.text.trim())
      .filter(Boolean);

    const statusNode = doc.selectFirst("div.gap-2 span.text-sm");
    const status = this.statusFromText(statusNode ? statusNode.text : "");

    const summaryNode = doc.selectFirst("div.mb-4.order-2:not(.lg\\:grid-in-buttons)");
    const paragraphs = summaryNode ? summaryNode.select("p").map((node) => node.text.trim()) : [];
    const description = paragraphs.length ? paragraphs.join("\n\n") : (summaryNode ? summaryNode.text.trim() : "");

    return {
      name,
      link: url,
      imageUrl: cover,
      description,
      author,
      genre,
      status,
      chapters: await this.getChapterList(url)
    };
  }

  paragraphsToHtml(nodes) {
    return nodes
      .map((text) => "<p>" + String(text).trim() + "</p>")
      .filter((line) => line !== "<p></p>")
      .join("\n");
  }

  async getHtmlContent(name, url) {
    const chapterUrl = String(url || "");
    if (!this.nonce) await this.updateNonce(chapterUrl);
    const headers = Object.assign({}, this.getHeaders(chapterUrl), {
      Referer: chapterUrl + "/",
      "x-nonce": this.nonce || "",
      "Content-Type": "application/json"
    });
    let response;
    try {
      response = await this.requestPost(chapterUrl + "/content", headers, { captcha_response: "" });
    } catch (error) {
      const doc = await this.requestDoc(chapterUrl, this.getHeaders(chapterUrl));
      return this.paragraphsToHtml(
        doc.select("div.justify-center > div.mb-4 p").map((node) => node.text)
      );
    }

    try {
      const parsed = JSON.parse(response);
      if (parsed.success === false) {
        if (parsed.message === "Invalid security.") {
          this.nonce = null;
          await this.updateNonce(chapterUrl);
          return await this.getHtmlContent(name, url);
        }
        if (parsed.captcha === true) return "<p>Captcha required. Please read in WebView.</p>";
      }
    } catch (error) {
      // Not JSON: continue decoding the obfuscated HTML body.
    }

    const doc = new Document(this.decodeContent(response));
    doc.select("span").forEach((span) => {
      const text = (span.text || "").toLowerCase();
      if (text.includes("storyseedling") || text.includes("story seedling")) span.text = "";
    });
    const paragraphs = doc.select("p").map((node) => node.text.trim()).filter(Boolean);
    return this.paragraphsToHtml(paragraphs.length ? paragraphs : [doc.text || ""]);
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("storyseedling") || line.includes("<p"))
      .join("\n");
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [
          { name: "Recent", value: "recent" },
          { name: "Popular", value: "popular" },
          { name: "A-Z", value: "alphabetical" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
