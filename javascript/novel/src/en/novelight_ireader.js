const mangayomiSources = [
  {
    "name": "Novelight",
    "id": 1882212062,
    "baseUrl": "https://novelight.net",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelight.net/",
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
    "notes": "Behavioral port from IReader. CSRF-driven AJAX chapter pagination and content.",
    "pkgPath": "novel/src/en/novelight_ireader.js"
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
    doc.select("a.item").forEach((item) => {
      const href = item.getHref || "";
      const titleNode = item.selectFirst("div.title");
      if (!href || !titleNode) return;
      const imgNode = item.selectFirst("img");
      let cover = imgNode ? (imgNode.attr("src") || "") : "";
      if (cover && !cover.startsWith("http")) cover = this.source.baseUrl + cover;
      list.push({ name: String(titleNode.text).trim(), link: this.absolute(href), imageUrl: cover });
    });
    const next = doc.selectFirst("a.next") || doc.selectFirst("a[rel=next]");
    return { list, hasNextPage: !!next };
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/catalog/?ordering=popularity&page=" + page;
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getLatestUpdates(page) {
    const url = this.source.baseUrl + "/catalog/?ordering=-time_updated&page=" + page;
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async search(query, page, filters) {
    const orderings = ["popularity", "-time_updated", "-time_created", "title"];
    const sort = filters && filters[1] ? filters[1].state : 0;
    const ordering = orderings[sort] || "popularity";
    const q = String(query || "").trim();
    const url = q
      ? this.source.baseUrl + "/catalog/?search=" + encodeURIComponent(q)
      : this.source.baseUrl + "/catalog/?ordering=" + ordering + "&page=" + page;
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h1");
    const coverNode = doc.selectFirst(".poster > img");
    const descNode = doc.selectFirst("section.text-info.section > p");
    let cover = coverNode ? (coverNode.attr("src") || "") : "";
    if (cover && !cover.startsWith("http")) cover = this.source.baseUrl + cover;
    let author = "";
    let status = 5;
    const genre = [];
    doc.select("div.mini-info > .item").forEach((item) => {
      const subNode = item.selectFirst(".sub-header");
      const infoNode = item.selectFirst("div.info");
      const type = subNode ? String(subNode.text).trim() : "";
      if (type === "Author") {
        author = infoNode ? String(infoNode.text).trim() : "";
      } else if (type === "Status") {
        const value = infoNode ? String(infoNode.text).trim().toLowerCase() : "";
        if (value === "releasing") status = 0;
        else if (value === "completed") status = 1;
        else status = 5;
      } else if (type === "Translation") {
        const value = infoNode ? String(infoNode.text).trim().toLowerCase() : "";
        if (value === "ongoing" && status === 5) status = 0;
      } else if (type === "Genres" && infoNode) {
        infoNode.select("a").forEach((link) => genre.push(String(link.text).trim()));
      }
    });

    const raw = await this.requestText(url, this.getHeaders(url));
    const csrfMatch = raw.match(/window\.CSRF_TOKEN = "([^"]+)"/);
    const bookMatch = raw.match(/const OBJECT_BY_COMMENT = (\d+)/);
    const csrf = csrfMatch ? csrfMatch[1] : "";
    const bookId = bookMatch ? bookMatch[1] : "";
    const options = raw.match(/<option value="(\d+)"/g) || [];
    let totalPages = 1;
    if (options.length) {
      const last = options[options.length - 1].match(/<option value="(\d+)"/);
      if (last) totalPages = parseInt(last[1], 10) || 1;
    }
    const chapters = [];
    for (let p = totalPages; p >= 1; p--) {
      try {
        const ajax = this.source.baseUrl + "/book/ajax/chapter-pagination?csrfmiddlewaretoken=" + csrf + "&book_id=" + bookId + "&page=" + p;
        const headers = Object.assign({}, this.getHeaders(url), { Referer: url, "X-Requested-With": "XMLHttpRequest" });
        const payload = JSON.parse(await this.requestText(ajax, headers));
        if (!payload || !payload.html) continue;
        const chapterDoc = new Document("<html>" + payload.html + "</html>");
        chapterDoc.select("a[href]").forEach((item) => {
          const href = item.getHref || "";
          if (!href) return;
          const titleNode = item.selectFirst(".title");
          const costNode = item.selectFirst(".cost");
          const title = titleNode ? String(titleNode.text).trim() : "Chapter";
          const locked = !!(costNode && String(costNode.text).trim());
          chapters.push({
            name: locked ? "🔒 " + title : title,
            url: this.absolute(href),
            scanlator: "",
            dateUpload: "0"
          });
        });
      } catch (error) {
        continue;
      }
    }
    if (!chapters.length) {
      doc.select("a[href*=/chapter/]").forEach((item) => {
        const href = item.getHref || "";
        if (!href) return;
        const titleNode = item.selectFirst(".title");
        chapters.push({
          name: titleNode ? String(titleNode.text).trim() : "Chapter",
          url: this.absolute(href),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }
    chapters.reverse();
    return {
      name: titleNode ? String(titleNode.text).trim() : "",
      link: url,
      imageUrl: cover,
      description: descNode ? String(descNode.text).trim() : "",
      author: author,
      genre: genre,
      status: status,
      chapters: chapters
    };
  }

  async getHtmlContent(name, url) {
    const chapterUrl = this.absolute(url);
    const raw = await this.requestText(chapterUrl, this.getHeaders(chapterUrl));
    const csrfMatch = raw.match(/window\.CSRF_TOKEN = "([^"]+)"/);
    const idMatch = raw.match(/const CHAPTER_ID = "(\d+)"/);
    if (!idMatch) return "<p>Failed to extract chapter ID. Please read in WebView.</p>";
    const csrf = csrfMatch ? csrfMatch[1] : "";
    const ajax = this.source.baseUrl + "/book/ajax/read-chapter/" + idMatch[1];
    const headers = Object.assign({}, this.getHeaders(chapterUrl), { Cookie: "csrftoken=" + csrf, Referer: chapterUrl, "X-Requested-With": "XMLHttpRequest" });
    const payload = JSON.parse(await this.requestText(ajax, headers));
    let html = (payload && payload.content) ? payload.content : "";
    const className = (payload && payload["class"]) ? payload["class"] : "";
    if (className && html) {
      const inner = new Document("<html>" + html + "</html>").selectFirst("." + className);
      if (inner) html = inner.outerHtml;
    }
    return String(html).replace(/class="advertisment"/g, 'style="display:none;"');
  }

  cleanHtmlContent(html) {
    return String(html).split(/<br\s*\/?>\n?|<\/p>\n?|\n/i)
      .map((line) => line.replace(/<[^>]+>/g, "").trim())
      .filter(Boolean).join("\n");
  }

  getFilterList() {
    return [
      { type_name: "TitleFilter", name: "Title", state: "" },
      {
        type_name: "SelectFilter",
        name: "Sort By",
        state: 0,
        values: ["Popularity", "Latest Update", "Publication Date", "Title (A-Z)"].map((name, i) => ({ name, value: String(i) }))
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
