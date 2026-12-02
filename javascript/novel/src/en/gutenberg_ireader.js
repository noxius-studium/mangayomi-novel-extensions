const mangayomiSources = [
{
  "name": "Gutenberg",
  "id": 1743048351,
  "baseUrl": "https://www.gutenberg.org",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.gutenberg.org/",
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
  "notes": "Ported from IReader. Gutendex JSON catalog, dominant-heading chapter split, retry logic.",
  "pkgPath": "novel/src/en/gutenberg_ireader.js"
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

  encodeQuery(q) {
    return encodeURIComponent(String(q || "")).trim().replace(/%20/g, "+");
  }

  isBoilerplate(text) {
    const up = String(text || "").trim().toUpperCase();
    if (!up) return true;
    return up.includes("PROJECT GUTENBERG")
      || up.startsWith("*** START") || up.startsWith("*** END")
      || up === "CONTENTS" || up === "TABLE OF CONTENTS"
      || up.startsWith("TRANSCRIBER")
      || up.startsWith("BY ") || up.startsWith("TRANSLATED BY ");
  }

  isDivider(text) {
    return /^(PART|BOOK|VOLUME|SECTION|EPISODE)\s+[IVXLCDM\d]+\.?$/i.test(String(text || "").trim());
  }

  stripTags(html) {
    return String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  }

  async fetchCatalog(url) {
    let payload;
    try {
      payload = JSON.parse(await this.requestText(url, this.getHeaders(url)));
    } catch (error) {
      return { list: [], hasNextPage: false };
    }
    const results = payload && Array.isArray(payload.results) ? payload.results : [];
    const list = [];
    results.forEach((book) => {
      if (!book || !book.id || !book.title) return;
      let imageUrl = "";
      if (book.formats && book.formats["image/jpeg"]) imageUrl = book.formats["image/jpeg"];
      list.push({
        name: book.title,
        link: this.source.baseUrl + "/ebooks/" + book.id,
        imageUrl
      });
    });
    const next = payload.next;
    return { list, hasNextPage: !!next && String(next) !== "null" && String(next) !== "None" };
  }

  async fetchBookHtml(id) {
    try {
      return await this.requestDoc(this.source.baseUrl + "/cache/epub/" + id + "/pg" + id + "-images.html",
        this.getHeaders(this.source.baseUrl));
    } catch (error) {
      return await this.requestDoc(this.source.baseUrl + "/cache/epub/" + id + "/pg" + id + ".html",
        this.getHeaders(this.source.baseUrl));
    }
  }

  async getPopular(page) {
    return await this.fetchCatalog("https://gutendex.com/books/?languages=en&sort=popular&page=" + (Number(page) || 1));
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    const q = String(query || "").trim();
    const url = q
      ? "https://gutendex.com/books/?languages=en&search=" + this.encodeQuery(q) + "&page=" + (Number(page) || 1)
      : "https://gutendex.com/books/?languages=en&sort=popular&page=" + (Number(page) || 1);
    return await this.fetchCatalog(url);
  }

  async getDetail(url) {
    const id = url.split("/").filter(Boolean).pop();
    let info;
    try {
      info = JSON.parse(await this.requestText("https://gutendex.com/books/" + id + "/", this.getHeaders(url)));
    } catch (error) {
      info = {};
    }
    const authors = info.authors && Array.isArray(info.authors)
      ? info.authors.map((a) => a.name).filter(Boolean).join(", ") : "";
    const subjects = info.subjects && Array.isArray(info.subjects) ? info.subjects : [];
    let imageUrl = "";
    if (info.formats && info.formats["image/jpeg"]) imageUrl = info.formats["image/jpeg"];
    const summary = info.summaries && info.summaries.length ? info.summaries[0] : "";
    const description = summary || subjects.slice(0, 4).join("; ");
    const chapters = [];
    try {
      const doc = await this.fetchBookHtml(id);
      const tags = ["h2", "h3", "h1"];
      let best = "h2";
      let bestCount = 1;
      tags.forEach((tag) => {
        let count = 0;
        doc.select(tag).forEach((h) => { if (!this.isBoilerplate(String(h.text || ""))) count++; });
        if (count > bestCount) { bestCount = count; best = tag; }
      });
      const tag = best;
      const headings = doc.select(tag);
      const title = String(info.title || "").toLowerCase();
      let part = "";
      let sequence = 0;
      for (let i = 0; i < headings.length; i++) {
        const text = String(headings[i].text || "").trim();
        if (!text || this.isBoilerplate(text) || text.toLowerCase() === title) continue;
        if (this.isDivider(text)) { part = text; continue; }
        sequence++;
        chapters.push({
          name: (part ? part + " — " + text : text).slice(0, 200),
          url: url + "#chapter=" + i + "&tag=" + tag,
          scanlator: "",
          dateUpload: "0",
          number: sequence
        });
      }
    } catch (error) {
      // Fall through to the whole-text chapter below.
    }
    if (!chapters.length) {
      chapters.push({ name: "Full text", url: url + "#chapter=-1&tag=full", scanlator: "", dateUpload: "0" });
    }
    return {
      name: info.title || "",
      link: url,
      imageUrl,
      description,
      author: authors,
      genre: subjects,
      status: 1,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const hash = url.includes("#") ? url.slice(url.indexOf("#") + 1) : "";
    const params = {};
    hash.split("&").forEach((pair) => {
      const kv = pair.split("=");
      params[kv[0]] = kv[1];
    });
    const tag = params.tag || "h2";
    const index = parseInt(params.chapter, 10);
    const bookUrl = url.split("#")[0];
    const id = bookUrl.split("/").filter(Boolean).pop();
    const doc = await this.fetchBookHtml(id);
    if (tag === "full" || isNaN(index) || index < 0) {
      const parts = doc.select("p, blockquote, pre")
        .map((el) => String(el.text || "").trim())
        .filter((text) => text && !/END OF THE PROJECT GUTENBERG/i.test(text));
      return parts.map((text) => "<p>" + text + "</p>").join("\n");
    }
    const html = doc.outerHtml || "";
    const pattern = new RegExp("<" + tag + "\\b[^>]*>[\\s\\S]*?</" + tag + ">", "ig");
    const headings = [];
    let match;
    while ((match = pattern.exec(html)) !== null) {
      headings.push({ start: match.index, end: pattern.lastIndex, text: this.stripTags(match[0]) });
    }
    if (index >= headings.length) return "<p>Chapter unavailable.</p>";
    const from = headings[index].end;
    const to = headings[index + 1] ? headings[index + 1].start : html.length;
    const fragment = new Document(html.slice(from, to));
    const parts = [headings[index].text];
    fragment.select("p, blockquote, pre, li, h3, h4, h5, h6").forEach((el) => {
      const text = String(el.text || "").trim();
      if (text && !/END OF THE PROJECT GUTENBERG/i.test(text)) parts.push(text);
    });
    return parts.filter(Boolean).map((text) => "<p>" + text + "</p>").join("\n");
  }

  cleanHtmlContent(html) {
    return String(html).split("\n")
      .filter((line) => !line.includes("PROJECT GUTENBERG") && !line.includes("google_translate_element"))
      .join("\n");
  }

  getFilterList() {
    return [
      { type_name: "GroupFilter", name: "Title", state: [] }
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
