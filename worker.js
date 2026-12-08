async function runParkScraper(request) {
    const headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9"
    };

    const parkSources = [
        { cinema: "Park Cinema", branch: "Park Bulvar", source: "park", url: "https://new.parkcinema.az/en/cinemas/675aea0a2acad3103ea740db" },
        { cinema: "Park Cinema", branch: "Flame Towers", source: "park", url: "https://new.parkcinema.az/en/cinemas/675aea152acad3103ea749e6" },
        { cinema: "Park Cinema", branch: "Metropark", source: "park", url: "https://new.parkcinema.az/en/cinemas/675aea102acad3103ea74531" },
        { cinema: "Park Cinema", branch: "Deniz Mall", source: "park", url: "https://new.parkcinema.az/en/cinemas/675aea1b2acad3103ea74eb0" }
    ];

    async function fetchPage(src) {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 4000);
            const res = await fetch(src.url, { headers, signal: controller.signal });
            clearTimeout(timeoutId);
            return {
                cinema: src.cinema,
                branch: src.branch,
                source: src.source,
                url: src.url,
                ok: res.ok,
                html: res.ok ? await res.text() : ""
            };
        } catch {
            return {
                cinema: src.cinema,
                branch: src.branch,
                source: src.source,
                url: src.url,
                ok: false,
                html: ""
            };
        }
    }

    const parkPages = await Promise.all(parkSources.map(fetchPage));

    const kinoDirectoryUrl = "https://az.kinoafisha.info/en/cinema/";
    const kinoMoviesIndexUrl = "https://az.kinoafisha.info/en/baku/movies/";
    const directoryPage = await fetchPage({
        cinema: "Kinoafisha",
        branch: "Cinema directory",
        source: "kinoafisha-directory",
        url: kinoDirectoryUrl
    });

    function cleanText(value) {
        return String(value || "")
            .replace(/<[^>]*>/g, " ")
            .replace(/&amp;/gi, "&")
            .replace(/&#39;|&apos;/gi, "'")
            .replace(/&quot;/gi, '"')
            .replace(/&nbsp;/gi, " ")
            .replace(/\s+/g, " ")
            .trim();
    }

    function classifyCinema(name) {
        const n = String(name || "").toLowerCase();
        if (n.indexOf("park cinema") === 0) return "Park Cinema";
        if (n.indexOf("cinemaplus") === 0 || n === "bakixanov mall") return "CinemaPlus";
        if (n === "nizami") return "Nizami Cinema";
        return "Other Cinemas";
    }

    const discovered = [];
    if (directoryPage.html) {
        const linkPattern = /<a\b[^>]*href=["']([^"']*\/en\/baku\/cinema\/\d+\/?[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
        const seen = new Set();
        let match;
        while ((match = linkPattern.exec(directoryPage.html)) !== null) {
            const name = cleanText(match[2]);
            if (!name || name.length > 90) continue;

            const href = match[1].startsWith("http")
                ? match[1]
                : "https://az.kinoafisha.info" + (match[1].startsWith("/") ? match[1] : "/" + match[1]);
            const normalizedUrl = href.split("#")[0];
            if (seen.has(normalizedUrl)) continue;
            seen.add(normalizedUrl);

            const cinema = classifyCinema(name);
            let branch = cinema === "Park Cinema"
                ? name.replace(/^Park Cinema\s+/i, "")
                : (cinema === "CinemaPlus" && name === "Bakıxanov Mall" ? "CinemaPlus Bakıxanov Mall" : name);
            if (cinema === "Other Cinemas" && branch === "Deniz Mall") {
                branch = "Other Cinemas · Deniz Mall";
            }
            discovered.push({ cinema, branch, source: "kinoafisha", url: normalizedUrl });
        }
    }

    const moviesIndexPage = await fetchPage({
        cinema: "",
        branch: "",
        source: "kinoafisha-movie-index",
        url: kinoMoviesIndexUrl
    });

    const movieUrls = [];
    if (moviesIndexPage.html) {
        const movieLinkPattern = /<a\b[^>]*href=["']([^"']*\/en\/baku\/movies\/\d+\/?[^"']*)["'][^>]*>/gi;
        const seenMovies = new Set();
        let movieMatch;
        while ((movieMatch = movieLinkPattern.exec(moviesIndexPage.html)) !== null) {
            const rawHref = movieMatch[1];
            const absoluteUrl = rawHref.startsWith("http")
                ? rawHref
                : "https://az.kinoafisha.info" + (rawHref.startsWith("/") ? rawHref : "/" + rawHref);
            const normalizedUrl = absoluteUrl.split("#")[0];
            if (!seenMovies.has(normalizedUrl)) {
                seenMovies.add(normalizedUrl);
                movieUrls.push(normalizedUrl);
            }
        }
    }

    const kinoMoviePages = await Promise.all(movieUrls.slice(0, 10).map((url) => fetchPage({
        cinema: "",
        branch: "",
        source: "kinoafisha",
        url
    })));

    const pages = parkPages.concat([directoryPage], kinoMoviePages);

    return new Response(
        JSON.stringify({
            pages,
            venuesDiscovered: discovered.map(({ cinema, branch, url }) => ({ cinema, branch, url })),
            directoryUrl: kinoDirectoryUrl,
            movieIndexUrl: kinoMoviesIndexUrl,
            movieUrlsFound: movieUrls.length,
            moviePagesFetched: kinoMoviePages.filter((page) => page.ok && page.html).length
        }),
        {
            status: 200,
            headers: {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*",
                "Cache-Control": "public, max-age=300"
            }
        }
    );
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);

        if (url.pathname === "/.netlify/functions/park" || url.pathname === "/park") {
            if (request.method === "OPTIONS") {
                return new Response(null, {
                    status: 204,
                    headers: {
                        "Access-Control-Allow-Origin": "*",
                        "Access-Control-Allow-Methods": "GET, OPTIONS",
                        "Access-Control-Allow-Headers": "*"
                    }
                });
            }

            const cache = caches.default;
            const cacheKey = new Request(url.toString(), { method: "GET" });
            const cachedResponse = await cache.match(cacheKey);
            if (cachedResponse) {
                return cachedResponse;
            }

            const freshResponse = await runParkScraper(request);
            if (freshResponse.ok && ctx && typeof ctx.waitUntil === "function") {
                ctx.waitUntil(cache.put(cacheKey, freshResponse.clone()));
            }
            return freshResponse;
        }

        return env.ASSETS.fetch(request);
    }
};
