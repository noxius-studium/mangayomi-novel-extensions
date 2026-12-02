const mangayomiSources = [
  {
    "name": "NovelBuddy (IReader port)",
    "id": 2478394610,
    "baseUrl": "https://novelbuddy.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelbuddy.com/",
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
    "notes": "Ported from IReader. Adds exponential-backoff retries and rate-limit detection.",
    "pkgPath": "novel/src/en/novelbuddy_ireader.js"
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

  async searchPage({ query = "", genres = [], status = "all", sort = "views", page = 1 } = {}) {
    let slug = "/search?q=" + encodeURIComponent(query);
    for (const genre of genres) slug += "&genre[]=" + genre.toLowerCase();
    slug += "&status=" + status;
    slug += "&sort=" + sort;
    slug += "&page=" + page;

    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = [];
    doc.select(".book-item").forEach((item) => {
      const linkSection = item.selectFirst("a");
      if (!linkSection) return;
      const link = this.absolute(linkSection.getHref);
      const name = linkSection.attr("title") || linkSection.text;
      const imageNode = linkSection.selectFirst("img");
      const rawCover = imageNode ? imageNode.attr("data-src") : "";
      const imageUrl = rawCover.startsWith("//") ? "https:" + rawCover : rawCover;
      if (name && link) list.push({ name, link, imageUrl });
    });

    let hasNextPage = false;
    const paginator = doc.selectFirst(".paginator");
    if (paginator) {
      const lastPage = paginator.select("a").slice(-1)[0];
      if (lastPage) hasNextPage = !String(lastPage.className).includes("active");
    }
    return { list, hasNextPage };
  }

  async getPopular(page) {
    return await this.searchPage({ sort: "views", page });
  }

  async getLatestUpdates(page) {
    return await this.searchPage({ sort: "updated_at", page });
  }

  async search(query, page, filters) {
    const available = filters && filters.length >= 3;
    const genres = available && filters[0].state
      ? filters[0].state.filter((item) => item.state).map((item) => item.value)
      : [];
    const status = available ? filters[1].values[filters[1].state].value : "all";
    const sort = available ? filters[2].values[filters[2].state].value : "views";
    return await this.searchPage({ query, genres, status, sort, page });
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const name = doc.selectFirst(".name h1").text;
    const coverNode = doc.selectFirst(".img-cover img");
    let cover = coverNode ? coverNode.attr("data-src") || coverNode.attr("src") : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    const description = doc.selectFirst(".section-body.summary .content").text;
    const author = doc.selectFirst(".meta.box p:contains(Authors) a span").text;
    const genres = doc.select(".meta.box p:contains(Genres) a").map((item) => item.text);
    const statusText = doc.selectFirst(".meta.box p:contains(Status) a").text;
    const status = /completed/i.test(statusText) ? 1 : /ongoing/i.test(statusText) ? 0 : 5;

    // IReader extracts bookId from an inline script, then reads the chapters API.
    let chapterDoc = doc;
    const scriptText = doc.select("script").map((node) => node.text || node.outerHtml).join("\n");
    const match = scriptText.match(/bookId\s*=\s*(\d+)\s*;/);
    if (match) {
      const apiUrl = this.source.baseUrl + "/api/manga/" + match[1] + "/chapters?source=detail";
      chapterDoc = await this.requestDoc(apiUrl, this.getHeaders(apiUrl));
    }

    const chapters = [];
    chapterDoc.select("li").forEach((item) => {
      const titleNode = item.selectFirst(".chapter-title");
      const linkNode = item.selectFirst("a");
      if (!titleNode || !linkNode) return;
      const dateNode = item.selectFirst(".chapter-update");
      chapters.push({
        name: titleNode.text,
        url: this.absolute(linkNode.getHref),
        scanlator: "",
        dateUpload: dateNode ? String(new Date(dateNode.text).valueOf()) : "0"
      });
    });
    chapters.reverse();

    return {
      name,
      link: url,
      imageUrl: cover,
      description,
      author,
      genre: genres,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return doc.selectFirst(".chapter__content").outerHtml;
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("google_translate_element") && !line.includes("listen-chapter"))
      .join("\n");
  }

  getFilterList() {
    return [
      { type_name: "GroupFilter", name: "Genres", state: [] },
      {
        type_name: "SelectFilter",
        name: "Status",
        state: 0,
        values: [{ name: "All", value: "all" }, { name: "Ongoing", value: "ongoing" }, { name: "Completed", value: "completed" }]
      },
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [
          { name: "Views", value: "views" },
          { name: "Updated At", value: "updated_at" },
          { name: "Created At", value: "created_at" },
          { name: "Name", value: "name" },
          { name: "Rating", value: "rating" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
