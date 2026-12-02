const mangayomiSources = [
{
  "name": "LibraryGenesis",
  "id": 3604635509,
  "baseUrl": "https://libgen.li",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://libgen.li/",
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
  "notes": "Ported from IReader. LibGen HTML catalog, cover hydration, get.php link resolution, retry logic.",
  "pkgPath": "novel/src/en/libgen_ireader.js"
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

  absoluteUrl(href) {
    if (!href) return "";
    if (href.startsWith("http://") || href.startsWith("https://")) return href;
    if (href.startsWith("//")) return "https:" + href;
    if (href.startsWith("/")) return this.source.baseUrl + href;
    return this.source.baseUrl + "/" + href;
  }

  md5From(key) {
    const stripped = String(key || "").split("#")[0];
    const match = stripped.match(/[?&]md5=([0-9a-fA-F]{32})/);
    return match ? match[1] : "";
  }

  extFrom(key) {
    const match = String(key || "").match(/#ext=([^&#]+)/);
    return match ? match[1].toLowerCase() : "";
  }

  async fetchCoverUrl(md5) {
    if (!md5) return "";
    if (this.coverCache && this.coverCache[md5]) return this.coverCache[md5];
    const url = this.source.baseUrl + "/ads.php?md5=" + md5;
    try {
      const doc = await this.requestDoc(url, this.getHeaders(url));
      const img = doc.selectFirst("img[src*=\"covers\"]");
      const resolved = img ? this.absoluteUrl(img.attr("src")) : "";
      if (resolved) {
        if (!this.coverCache) this.coverCache = {};
        this.coverCache[md5] = resolved;
      }
      return resolved;
    } catch (error) {
      return "";
    }
  }

  hasNext(doc, list) {
    if (!list.length) return false;
    const links = doc.select("a");
    for (let i = 0; i < links.length; i++) {
      const text = String(links[i].text || "").trim();
      if (text === "Next" || text === "›" || text === "»") return true;
    }
    return false;
  }

  searchUrl(query, page) {
    const req = String(query || "").trim() ? this.encodeQuery(query) : "fmode:last";
    return this.source.baseUrl + "/index.php?req=" + req
      + "&columns%5B%5D=t&columns%5B%5D=a&objects%5B%5D=f&topics%5B%5D=l&res=25&page=" + (Number(page) || 1);
  }

  async fetchCatalog(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const stubs = [];
    doc.select("table#tablelibgen tbody tr").forEach((row) => {
      const cells = row.select("td");
      if (cells.length < 9) return;
      const titleCell = cells[0];
      const firstLink = titleCell.selectFirst("a");
      const title = String(firstLink ? firstLink.text : titleCell.text || "").trim();
      if (!title) return;
      const mirror = row.selectFirst("a[href*=\"ads.php?md5=\"]");
      const href = mirror ? mirror.attr("href") : "";
      const md5Match = href.match(/md5=([0-9a-fA-F]{32})/);
      if (!md5Match) return;
      const md5 = md5Match[1];
      const author = String(cells[1].text || "").trim();
      const year = String(cells[3].text || "").trim();
      const language = String(cells[4].text || "").trim();
      const size = String(cells[6].text || "").trim();
      const ext = String(cells[7].text || "").trim().toLowerCase();
      const bits = [];
      if (year) bits.push("Year: " + year);
      if (language) bits.push("Language: " + language);
      if (size) bits.push("Size: " + size);
      if (ext) bits.push("Format: " + ext.toUpperCase());
      stubs.push({
        name: title,
        link: this.source.baseUrl + "/ads.php?md5=" + md5 + "#ext=" + ext,
        imageUrl: "",
        author,
        description: bits.join(" · "),
        genres: [ext.toUpperCase(), language].filter(Boolean),
        status: 1,
        md5
      });
    });
    // IReader hydrates covers with 6 concurrent requests. Keep the same bound.
    for (let i = 0; i < stubs.length; i += 6) {
      const batch = stubs.slice(i, i + 6);
      await Promise.all(batch.map(async (book) => {
        book.imageUrl = await this.fetchCoverUrl(book.md5);
      }));
    }
    const list = stubs.map((book) => ({
      name: book.name, link: book.link, imageUrl: book.imageUrl
    }));
    return { list, hasNextPage: this.hasNext(doc, list) };
  }

  async getPopular(page) {
    return await this.fetchCatalog(this.searchUrl("", page));
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    return await this.fetchCatalog(this.searchUrl(query, page));
  }

  async getDetail(url) {
    const md5 = this.md5From(url);
    const doc = await this.requestDoc(this.source.baseUrl + "/ads.php?md5=" + md5, this.getHeaders(url));
    const fields = {};
    doc.select("table tr").forEach((row) => {
      const tds = row.select("td");
      if (tds.length < 2) return;
      const key = String(tds[0].text || "").trim().replace(/:$/, "");
      const value = String(tds[1].text || "").trim();
      if (key) fields[key] = value;
    });
    const img = doc.selectFirst("img[src*=\"covers\"]");
    let cover = img ? this.absoluteUrl(img.attr("src")) : "";
    const ext = this.extFrom(url) || "file";
    return {
      name: fields.Title || "",
      link: url,
      imageUrl: cover,
      description: String(fields.Description || "").trim(),
      author: fields["Author(s)"] || "",
      genre: [],
      status: 1,
      chapters: [{
        name: "Download " + ext.toUpperCase(),
        url: this.source.baseUrl + "/ads.php?md5=" + md5 + "#download=1",
        scanlator: "",
        dateUpload: "0"
      }]
    };
  }

  async getHtmlContent(name, url) {
    const md5 = this.md5From(url);
    const doc = await this.requestDoc(this.source.baseUrl + "/ads.php?md5=" + md5, this.getHeaders(url));
    const linkNode = doc.selectFirst("a[href^=\"get.php?md5=\"]");
    const downloadUrl = linkNode ? this.absoluteUrl(linkNode.attr("href")) : "";
    const lines = ["External download required"];
    lines.push("This item cannot be rendered in-app. Download it, then use Library → Import.");
    if (downloadUrl) lines.push("Direct download URL (session-keyed, short-lived): " + downloadUrl);
    lines.push("Mirror: " + this.source.baseUrl + "/ads.php?md5=" + md5);
    lines.push("Mirror: https://en.annas-archive.gl/md5/" + md5);
    lines.push("Mirror: https://libgen.pw/book/" + md5);
    return lines.map((line) => "<p>" + line + "</p>").join("\n");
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
