const mangayomiSources = [
  {
    "name": "StandardEbooks",
    "id": 3695540618,
    "baseUrl": "https://standardebooks.org",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://standardebooks.org/",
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
    "notes": "Ported from IReader StandardEbooks.kt: /ebooks catalog cards, single-page chapter sections keyed by section index.",
    "pkgPath": "novel/src/en/standardebooks_ireader.js"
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

  singlePageUrl(bookUrl) {
    return String(bookUrl || "").endsWith("/text/single-page")
      ? bookUrl
      : String(bookUrl || "").replace(/\/$/, "") + "/text/single-page";
  }

  chapterSections(doc) {
    return doc.select("section").filter((section) => {
      const epubType = section.attr("epub:type") || "";
      return epubType.includes("chapter") && !epubType.includes("frontmatter") && !epubType.includes("backmatter");
    });
  }

  firstImageUrl(node) {
    if (!node) return "";
    const srcset = node.attr("srcset") || "";
    const src = srcset ? srcset.split(" ")[0] : (node.attr("src") || "");
    return this.absolute(src);
  }

  async fetchCatalog(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const cards = doc.select('ol li.ebook, ol.ebooks-list li, ol li a[href^="/ebooks/"]');
    const seen = new Set();
    const list = [];
    cards.forEach((card) => {
      const link = card.selectFirst('a[href^="/ebooks/"]') || (card.getHref ? card : null);
      if (!link) return;
      const href = link.getHref || link.attr("href") || "";
      // IReader keeps only /ebooks/author/title links (three slashes).
      const parts = href.split("/").filter(Boolean);
      if (parts.length !== 2 || parts[0] !== "ebooks") return;
      if (seen.has(href)) return;
      seen.add(href);

      const titleNode = card.selectFirst('p[property="schema:name"], .title, h3');
      let title = titleNode ? titleNode.text.trim() : "";
      if (!title) title = link.attr("title") || "";
      if (!title) title = parts[1].replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
      const authorNode = card.selectFirst('[property="schema:name"] + p, .author, .contributors a');
      const cover = this.firstImageUrl(card.selectFirst("img"));
      list.push({
        name: title,
        link: this.absolute(href),
        imageUrl: cover,
        author: authorNode ? authorNode.text.trim() : ""
      });
    });

    let hasNextPage = !!doc.selectFirst('a[rel="next"]');
    if (!hasNextPage) {
      hasNextPage = doc.select("nav.pagination a").some((a) => /next/i.test(a.text || ""));
    }
    return { list, hasNextPage };
  }

  async getPopular(page) {
    return await this.fetchCatalog(this.source.baseUrl + "/ebooks?page=" + page + "&per-page=24");
  }

  async getLatestUpdates(page) {
    return await this.fetchCatalog(this.source.baseUrl + "/ebooks?page=" + page + "&per-page=24");
  }

  async search(query, page, filters) {
    const q = encodeURIComponent(String(query || "").trim());
    const url = q
      ? this.source.baseUrl + "/ebooks?query=" + q + "&page=" + page + "&per-page=24"
      : this.source.baseUrl + "/ebooks?page=" + page + "&per-page=24";
    return await this.fetchCatalog(url);
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst('h1[property="schema:name"], h1');
    const name = nameNode ? nameNode.text.trim() : "";

    const authors = doc
      .select('[property="schema:author"] [property="schema:name"], .author a')
      .map((node) => node.text.trim())
      .filter(Boolean);
    const author = Array.from(new Set(authors)).join(", ");

    const coverNode = doc.selectFirst("img.cover, picture source, figure img");
    let cover = coverNode ? this.firstImageUrl(coverNode) : "";

    const descriptionNode = doc.selectFirst('section#description, .description, [property="schema:description"]');
    const description = descriptionNode ? descriptionNode.text.trim() : "";

    const genre = doc
      .select('[property="schema:keywords"] a, .tags a, section#tags a')
      .map((node) => node.text.trim())
      .filter(Boolean)
      .filter((value, index, arr) => arr.indexOf(value) === index);

    // IReader reads chapters from the single-page reading view.
    const single = this.singlePageUrl(url);
    const chapterDoc = await this.requestDoc(single, this.getHeaders(single));
    const sections = this.chapterSections(chapterDoc);
    const chapters = sections.length
      ? sections.map((section, index) => {
          const heading = section.selectFirst("h1, h2, h3, h4");
          const sectionName = heading && heading.text.trim()
            ? heading.text.trim().slice(0, 200)
            : "Chapter " + (index + 1);
          return {
            name: sectionName,
            url: single + "#section-" + index,
            scanlator: "",
            dateUpload: "0"
          };
        })
      : [{ name: "Full text", url: single + "#full", scanlator: "", dateUpload: "0" }];

    return {
      name,
      link: url,
      imageUrl: cover,
      description,
      author,
      genre,
      status: 1,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const raw = String(url || "");
    const hashIndex = raw.indexOf("#");
    const pageUrl = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
    const fragment = hashIndex >= 0 ? raw.slice(hashIndex + 1) : "";
    const doc = await this.requestDoc(pageUrl, this.getHeaders(pageUrl));
    if (fragment.startsWith("section-")) {
      const index = parseInt(fragment.slice("section-".length), 10);
      const section = this.chapterSections(doc)[index];
      return section ? section.outerHtml : "";
    }
    return this.chapterSections(doc).map((section) => section.outerHtml).join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("standardebooks.org") || line.includes("<p"))
      .join("\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
