const mangayomiSources = [
  {
    "name": "ArchiveOfOurOwn",
    "id": 3711917611,
    "baseUrl": "https://archiveofourown.org",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://archiveofourown.org/",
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
    "notes": "Behavioral port from IReader with local exponential-backoff retries and rate-limit detection.",
    "pkgPath": "novel/src/en/ao3_ireader.js"
  }
];

// Standalone Mangayomi extensions have no module imports, so retry helpers live here.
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

  async requestPostText(url, body, headers) {
    return await cfRetry(async () => {
      const response = await this.client.post(url, headers || this.getHeaders(url), body);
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
    return new Document(await this.requestText(url, headers || this.getHeaders(url)));
  }

  async jsonGet(url) {
    return JSON.parse(await this.requestText(url, this.getHeaders(url)));
  }

  absolute(href) {
    if (!href) return "";
    const value = String(href);
    if (/^https?:\/\//i.test(value)) return value;
    if (value.indexOf("//") === 0) return "https:" + value;
    if (value.charAt(0) === "#" || /^javascript:/i.test(value)) return "";
    return this.source.baseUrl + (value.charAt(0) === "/" ? value : "/" + value);
  }

  txt(node) {
    return node ? String(node.text == null ? "" : node.text).trim() : "";
  }

  attr(node, name) {
    return node ? String(node.attr(name) || "") : "";
  }

  coverUrl(raw) {
    if (!raw) return "";
    const value = String(raw);
    if (value.indexOf("//") === 0) return "https:" + value;
    return value;
  }

  statusFromText(text) {
    const value = String(text || "");
    if (/completed|complete/i.test(value)) return 1;
    if (/ongoing|in progress/i.test(value)) return 0;
    return 5;
  }

  stripTags(html) {
    return String(html == null ? "" : html)
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .trim();
  }

  paragraphs(html) {
    return String(html == null ? "" : html)
      .split(/<br\s*\/?>|<\/p>|\r?\n/i)
      .map((part) => this.stripTags(part))
      .filter((part) => part.length > 0);
  }

  slugFromUrl(url) {
    return String(url || "")
      .replace(this.source.baseUrl, "")
      .replace(/^\/+|\/+$/g, "");
  }

  ao3Url(page, query, sortBy, completion) {
    let url = this.source.baseUrl + "/works/search?page=" + page +
      "&work_search%5Blanguage_id%5D=en" +
      "&work_search%5Bsort_column%5D=" + sortBy +
      "&work_search%5Bsort_direction%5D=desc";
    if (completion) url += "&work_search%5Bcomplete%5D=" + completion;
    if (query) url += "&work_search%5Bquery%5D=" + String(query).trim().replace(/ /g, "+");
    return url;
  }

  async ao3List(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select("li.work").forEach((item) => {
      const linkNode = item.selectFirst("h4.heading > a");
      if (!linkNode) return;
      const name = this.txt(linkNode);
      const href = linkNode.getHref || this.attr(linkNode, "href");
      if (name && href) list.push({ name, link: this.absolute(href), imageUrl: "" });
    });
    return { list, hasNextPage: !!doc.selectFirst("li.next a") };
  }

  async getPopular(page) {
    return await this.ao3List(this.ao3Url(page, "", "hits", ""));
  }

  async getLatestUpdates(page) {
    return await this.ao3List(this.ao3Url(page, "", "revised_at", ""));
  }

  async search(query, page, filters) {
    const sortValues = ["hits", "kudos", "comments", "bookmarks", "word_count", "revised_at", "created_at"];
    const completionValues = ["", "T", "F"];
    let sortIndex = 0;
    let completionIndex = 0;
    if (filters && filters.length >= 2) {
      sortIndex = filters[0].state || 0;
      completionIndex = filters[1].state || 0;
    }
    const sortBy = sortValues[sortIndex] || "hits";
    const completion = completionValues[completionIndex] || "";
    return await this.ao3List(this.ao3Url(page, query, sortBy, completion));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const name = this.txt(doc.selectFirst("h2.title"));
    const author = doc.select("a[rel=author]").map((node) => this.txt(node)).filter(Boolean).join(", ");
    const genres = doc.select("dd.freeform.tags li a.tag").map((node) => this.txt(node)).filter(Boolean);
    const parts = [];
    const addPart = (label, selector) => {
      const value = doc.select(selector).map((node) => this.txt(node)).filter(Boolean).join(", ");
      if (value) parts.push(label + ": " + value);
    };
    addPart("Fandom", "dd.fandom.tags li a.tag");
    addPart("Rating", "dd.rating.tags li a.tag");
    addPart("Warning", "dd.warning.tags li a.tag");
    const summary = this.txt(doc.selectFirst("blockquote.userstuff"));
    if (summary) parts.push("Summary: " + summary);
    addPart("Relationships", "dd.relationship.tags li a.tag");
    addPart("Characters", "dd.character.tags li a.tag");
    const description = parts.join("\n\n");
    const status = /Updated/i.test(this.txt(doc.selectFirst("dt.status"))) ? 0 : 1;

    const key = this.slugFromUrl(url);
    const chapters = [];
    const select = doc.selectFirst("#chapter_index select");
    if (select) {
      select.select("option").forEach((option) => {
        const code = this.attr(option, "value");
        if (!code) return;
        chapters.push({
          name: this.txt(option),
          url: this.absolute(key + "/chapters/" + code),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }
    if (chapters.length === 0) {
      doc.select("#chapters h3.title").forEach((titleEl) => {
        let chapterName = this.txt(titleEl).split(":").slice(1).join(":").trim();
        if (!chapterName) chapterName = this.txt(doc.selectFirst(".work .title.heading"));
        const firstAnchor = titleEl.selectFirst("a");
        const href = firstAnchor ? (firstAnchor.getHref || this.attr(firstAnchor, "href")) : "";
        const match = String(href).match(/\/chapters\/(\d+)/);
        if (!match) return;
        chapters.push({
          name: chapterName,
          url: this.absolute(key + "/chapters/" + match[1]),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }
    if (chapters.length === 0) {
      chapters.push({ name: name, url: url, scanlator: "", dateUpload: "0" });
    }

    return {
      name,
      link: url,
      imageUrl: "",
      description,
      author,
      genre: genres,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("div#chapters > div");
    let html = node ? node.html : "";
    html = html.replace(/<h3[^>]*id=["']work["'][^>]*>[\s\S]*?<\/h3>/gi, "");
    html = html.replace(/<a\s[^>]*?href=["'][^"']*["']\s*([^>]*)>/gi, "<a $1>");
    return html;
  }

  cleanHtmlContent(html) {
    return this.paragraphs(html).join("\n");
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort by",
        state: 0,
        values: [
          { name: "Hits", value: "hits" },
          { name: "Kudos", value: "kudos" },
          { name: "Comments", value: "comments" },
          { name: "Bookmarks", value: "bookmarks" },
          { name: "Word Count", value: "word_count" },
          { name: "Date Updated", value: "revised_at" },
          { name: "Date Posted", value: "created_at" }
        ]
      },
      {
        type_name: "SelectFilter",
        name: "Completion",
        state: 0,
        values: [
          { name: "All works", value: "" },
          { name: "Complete only", value: "T" },
          { name: "In progress only", value: "F" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
