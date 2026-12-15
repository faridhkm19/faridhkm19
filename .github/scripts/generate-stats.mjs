#!/usr/bin/env node
/**
 * Generates Minimalist Modern (Linear/Vercel-inspired) GitHub Analytics SVGs
 * in both Dark and Light themes for GitHub Profile READMEs.
 *
 * Outputs (into OUTPUT_DIR, default "dist"):
 *  - stats-overview-dark.svg
 *  - stats-overview-light.svg
 *  - stats-languages-dark.svg
 *  - stats-languages-light.svg
 *
 * Uses GitHub GraphQL API first (works best with GH_PAT or GITHUB_TOKEN),
 * and gracefully falls back to GitHub public REST API + contribution calendar
 * so the workflow never breaks even without a Personal Access Token.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "faridhkm19";
const TOKEN = process.env.GITHUB_TOKEN || "";
const OUTPUT_DIR = process.env.OUTPUT_DIR || "dist";
const IS_MOCK = process.argv.includes("--mock");

const FALLBACK_LANG_COLORS = {
  JavaScript: "#F1E05A",
  TypeScript: "#3178C6",
  Dart: "#00B4AB",
  Java: "#B07219",
  HTML: "#E34C26",
  CSS: "#563D7C",
  SCSS: "#C6538C",
  Python: "#3572A5",
  Kotlin: "#A97BFF",
  Swift: "#F05138",
  PHP: "#4F5D95",
  SQL: "#E38C00",
  Shell: "#89E051",
  "C++": "#F34B7D",
  C: "#555555",
  Go: "#00ADD8",
  Rust: "#DEA584",
  Vue: "#41B883",
  Svelte: "#FF3E00",
};

const THEMES = {
  dark: {
    bgStart: "#09090B",
    bgEnd: "#111012",
    border: "#27272A",
    divider: "#27272A",
    cardCellBg: "#111113",
    cardCellBorder: "#1E1E22",
    textPrimary: "#FAFAFA",
    textSecondary: "#A1A1AA",
    textMuted: "#71717A",
    accent: "#E26D33",
    accentSoft: "#F08A56",
    trackBg: "#1E1E22",
    glowOpacity: "0.18",
  },
  light: {
    bgStart: "#FFFFFF",
    bgEnd: "#FAF9F8",
    border: "#E4E4E7",
    divider: "#E4E4E7",
    cardCellBg: "#F8F8F9",
    cardCellBorder: "#ECECEF",
    textPrimary: "#09090B",
    textSecondary: "#52525B",
    textMuted: "#71717A",
    accent: "#E26D33",
    accentSoft: "#E26D33",
    trackBg: "#E4E4E7",
    glowOpacity: "0.10",
  },
};

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatNumber(num) {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}m`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-US").format(num);
}

function computeStreaks(days) {
  if (!days || days.length === 0) {
    return { currentStreak: 0, longestStreak: 0 };
  }

  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let longestStreak = 0;
  let running = 0;

  for (const day of sorted) {
    if (day.active) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
  }

  // Current streak: count backwards from today (allowing today to be 0 if yesterday was active)
  let currentStreak = 0;
  let idx = sorted.length - 1;
  if (idx >= 0 && !sorted[idx].active) {
    idx -= 1;
  }
  while (idx >= 0 && sorted[idx].active) {
    currentStreak += 1;
    idx -= 1;
  }

  return { currentStreak, longestStreak };
}

async function fetchViaGraphQL() {
  if (!TOKEN) return null;

  const query = `
    query($login: String!) {
      user(login: $login) {
        followers { totalCount }
        pullRequests { totalCount }
        issues { totalCount }
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: { field: UPDATED_AT, direction: DESC }) {
          totalCount
          nodes {
            stargazerCount
            forkCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node {
                  name
                  color
                }
              }
            }
          }
        }
      }
    }
  `;

  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "faridhkm19-profile-stats",
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });

  if (!response.ok) {
    throw new Error(`GraphQL HTTP ${response.status}`);
  }

  const json = await response.json();
  if (json.errors && !json.data?.user) {
    throw new Error(`GraphQL errors: ${json.errors.map((e) => e.message).join("; ")}`);
  }

  const user = json.data?.user;
  if (!user) return null;

  const calendar = user.contributionsCollection?.contributionCalendar;
  const days = (calendar?.weeks || [])
    .flatMap((w) => w.contributionDays || [])
    .map((d) => ({ date: d.date, active: d.contributionCount > 0 }));

  const { currentStreak, longestStreak } = computeStreaks(days);

  const repos = user.repositories?.nodes || [];
  const totalStars = repos.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);

  const langMap = new Map();
  for (const repo of repos) {
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node.name;
      const color = edge.node.color || FALLBACK_LANG_COLORS[name] || "#E26D33";
      const prev = langMap.get(name) || { name, color, size: 0 };
      prev.size += edge.size;
      langMap.set(name, prev);
    }
  }

  return {
    totalContributions: calendar?.totalContributions ?? 0,
    currentStreak,
    longestStreak,
    totalRepos: user.repositories?.totalCount ?? repos.length,
    totalStars,
    totalPRs: user.pullRequests?.totalCount ?? 0,
    totalIssues: user.issues?.totalCount ?? 0,
    followers: user.followers?.totalCount ?? 0,
    languages: rankLanguages(langMap),
  };
}

async function fetchViaPublicFallback() {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "faridhkm19-profile-stats",
  };
  if (TOKEN) {
    headers.Authorization = `Bearer ${TOKEN}`;
  }

  const [userRes, reposRes, prRes, issueRes, contribRes] = await Promise.all([
    fetch(`https://api.github.com/users/${USERNAME}`, { headers }),
    fetch(`https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner`, { headers }),
    fetch(`https://api.github.com/search/issues?q=author:${USERNAME}+type:pr&per_page=1`, { headers }),
    fetch(`https://api.github.com/search/issues?q=author:${USERNAME}+type:issue&per_page=1`, { headers }),
    fetch(`https://github.com/users/${USERNAME}/contributions`, {
      headers: { "User-Agent": "faridhkm19-profile-stats" },
    }),
  ]);

  const user = userRes.ok ? await userRes.json() : {};
  const allRepos = reposRes.ok ? await reposRes.json() : [];
  const ownRepos = Array.isArray(allRepos) ? allRepos.filter((r) => !r.fork) : [];
  const prData = prRes.ok ? await prRes.json() : {};
  const issueData = issueRes.ok ? await issueRes.json() : {};

  // Aggregate language bytes across owned non-fork repositories
  const langMap = new Map();
  const langResponses = await Promise.all(
    ownRepos.slice(0, 40).map(async (repo) => {
      try {
        const res = await fetch(repo.languages_url, { headers });
        return res.ok ? await res.json() : {};
      } catch {
        return {};
      }
    })
  );

  for (const repoLangs of langResponses) {
    for (const [name, size] of Object.entries(repoLangs)) {
      const color = FALLBACK_LANG_COLORS[name] || "#E26D33";
      const prev = langMap.get(name) || { name, color, size: 0 };
      prev.size += Number(size) || 0;
      langMap.set(name, prev);
    }
  }

  // Parse public contribution calendar HTML
  let totalContributions = 0;
  const days = [];
  if (contribRes.ok) {
    const html = await contribRes.text();
    const totalMatch = html.match(/([\d,]+)\s+contributions?\s+in the last year/i);
    if (totalMatch) {
      totalContributions = Number(totalMatch[1].replace(/,/g, "")) || 0;
    }

    const cellRegex = /data-date="(\d{4}-\d{2}-\d{2})"[^>]*data-level="(\d+)"/g;
    let match;
    while ((match = cellRegex.exec(html)) !== null) {
      days.push({ date: match[1], active: Number(match[2]) > 0 });
    }
    if (days.length === 0) {
      const altRegex = /data-level="(\d+)"[^>]*data-date="(\d{4}-\d{2}-\d{2})"/g;
      while ((match = altRegex.exec(html)) !== null) {
        days.push({ date: match[2], active: Number(match[1]) > 0 });
      }
    }
  }

  const { currentStreak, longestStreak } = computeStreaks(days);
  const totalStars = ownRepos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0);

  return {
    totalContributions,
    currentStreak,
    longestStreak,
    totalRepos: ownRepos.length || user.public_repos || 0,
    totalStars,
    totalPRs: prData.total_count ?? 0,
    totalIssues: issueData.total_count ?? 0,
    followers: user.followers ?? 0,
    languages: rankLanguages(langMap),
  };
}

function rankLanguages(langMap) {
  const entries = [...langMap.values()].filter((l) => l.size > 0);
  entries.sort((a, b) => b.size - a.size);
  const top = entries.slice(0, 6);
  const total = top.reduce((sum, l) => sum + l.size, 0) || 1;
  return top.map((l) => ({
    name: l.name,
    color: l.color,
    percent: (l.size / total) * 100,
  }));
}

function getMockStats() {
  return {
    totalContributions: 526,
    currentStreak: 6,
    longestStreak: 21,
    totalRepos: 9,
    totalStars: 12,
    totalPRs: 18,
    totalIssues: 7,
    followers: 15,
    languages: [
      { name: "JavaScript", color: "#F1E05A", percent: 41.2 },
      { name: "Dart", color: "#00B4AB", percent: 26.8 },
      { name: "Java", color: "#B07219", percent: 17.4 },
      { name: "CSS", color: "#563D7C", percent: 7.3 },
      { name: "HTML", color: "#E34C26", percent: 4.8 },
      { name: "TypeScript", color: "#3178C6", percent: 2.5 },
    ],
  };
}

function renderOverviewSvg(stats, mode) {
  const t = THEMES[mode];
  const today = new Date().toISOString().slice(0, 10);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="412" height="198" viewBox="0 0 412 198" fill="none" role="img" aria-label="GitHub Overview Statistics for ${escapeXml(USERNAME)}">
  <defs>
    <linearGradient id="ov-bg-${mode}" x1="0" y1="0" x2="412" y2="198" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${t.bgStart}" />
      <stop offset="100%" stop-color="${t.bgEnd}" />
    </linearGradient>
    <radialGradient id="ov-glow-${mode}" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(360 18) rotate(140) scale(210 130)">
      <stop offset="0%" stop-color="${t.accent}" stop-opacity="${t.glowOpacity}" />
      <stop offset="100%" stop-color="${t.accent}" stop-opacity="0" />
    </radialGradient>
    <clipPath id="ov-clip-${mode}">
      <rect x="0.5" y="0.5" width="411" height="197" rx="12" />
    </clipPath>
    <style>
      .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif; }
      .mono { font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace; }
    </style>
  </defs>

  <g clip-path="url(#ov-clip-${mode})">
    <rect width="412" height="198" fill="url(#ov-bg-${mode})" />
    <rect width="412" height="198" fill="url(#ov-glow-${mode})" />
  </g>
  <rect x="0.5" y="0.5" width="411" height="197" rx="12" stroke="${t.border}" stroke-width="1" />

  <!-- Header -->
  <rect x="20" y="17" width="3" height="14" rx="1.5" fill="${t.accent}" />
  <text x="32" y="27.5" class="mono" font-size="10.5" font-weight="600" fill="${t.textSecondary}" letter-spacing="0.9">GITHUB OVERVIEW</text>
  <text x="390" y="27.5" text-anchor="end" class="mono" font-size="10.5" fill="${t.textMuted}">@${escapeXml(USERNAME)}</text>
  <line x1="1" y1="44" x2="411" y2="44" stroke="${t.divider}" stroke-width="1" />

  <!-- 2x2 Bento Metric Cells -->
  <!-- Cell 1: Contributions (1Y) -->
  <rect x="18" y="56" width="182" height="52" rx="8" fill="${t.cardCellBg}" stroke="${t.cardCellBorder}" stroke-width="1" />
  <text x="30" y="73" class="mono" font-size="9.5" fill="${t.textMuted}" letter-spacing="0.5">CONTRIBUTIONS (1Y)</text>
  <text x="30" y="98" class="sans" font-size="22" font-weight="700" fill="${t.textPrimary}" letter-spacing="-0.6">${escapeXml(formatNumber(stats.totalContributions))}</text>
  <text x="188" y="96" text-anchor="end" class="mono" font-size="10" fill="${t.accentSoft}">active</text>

  <!-- Cell 2: Streaks -->
  <rect x="212" y="56" width="182" height="52" rx="8" fill="${t.cardCellBg}" stroke="${t.cardCellBorder}" stroke-width="1" />
  <text x="224" y="73" class="mono" font-size="9.5" fill="${t.textMuted}" letter-spacing="0.5">LONGEST STREAK</text>
  <text x="224" y="98" class="sans" font-size="22" font-weight="700" fill="${t.textPrimary}" letter-spacing="-0.6">${escapeXml(stats.longestStreak)}d</text>
  <text x="382" y="96" text-anchor="end" class="mono" font-size="10" fill="${t.textMuted}">now ${escapeXml(stats.currentStreak)}d</text>

  <!-- Cell 3: Repositories & Stars -->
  <rect x="18" y="116" width="182" height="52" rx="8" fill="${t.cardCellBg}" stroke="${t.cardCellBorder}" stroke-width="1" />
  <text x="30" y="133" class="mono" font-size="9.5" fill="${t.textMuted}" letter-spacing="0.5">REPOSITORIES</text>
  <text x="30" y="158" class="sans" font-size="22" font-weight="700" fill="${t.textPrimary}" letter-spacing="-0.6">${escapeXml(formatNumber(stats.totalRepos))}</text>
  <text x="188" y="156" text-anchor="end" class="mono" font-size="10" fill="${t.textMuted}">★ ${escapeXml(formatNumber(stats.totalStars))}</text>

  <!-- Cell 4: Pull Requests & Issues -->
  <rect x="212" y="116" width="182" height="52" rx="8" fill="${t.cardCellBg}" stroke="${t.cardCellBorder}" stroke-width="1" />
  <text x="224" y="133" class="mono" font-size="9.5" fill="${t.textMuted}" letter-spacing="0.5">PULL REQUESTS</text>
  <text x="224" y="158" class="sans" font-size="22" font-weight="700" fill="${t.textPrimary}" letter-spacing="-0.6">${escapeXml(formatNumber(stats.totalPRs))}</text>
  <text x="382" y="156" text-anchor="end" class="mono" font-size="10" fill="${t.textMuted}">${escapeXml(formatNumber(stats.totalIssues))} issues</text>

  <!-- Footer -->
  <text x="20" y="185" class="mono" font-size="9.5" fill="${t.textMuted}">Auto-synced via GitHub Actions</text>
  <text x="392" y="185" text-anchor="end" class="mono" font-size="9.5" fill="${t.textMuted}">${escapeXml(today)}</text>
</svg>
`;
}

function renderLanguagesSvg(stats, mode) {
  const t = THEMES[mode];
  const langs = stats.languages.length > 0
    ? stats.languages
    : [{ name: "No data", color: t.accent, percent: 100 }];

  const barX = 20;
  const barY = 62;
  const barWidth = 372;
  const barHeight = 8;

  // Build segmented bar rectangles
  let cursor = barX;
  const segments = langs
    .map((lang, index) => {
      const isLast = index === langs.length - 1;
      const segWidth = isLast
        ? Math.max(0, barX + barWidth - cursor)
        : Math.max(2, (lang.percent / 100) * barWidth);
      const rect = `    <rect x="${cursor.toFixed(2)}" y="${barY}" width="${segWidth.toFixed(2)}" height="${barHeight}" fill="${escapeXml(lang.color)}" />`;
      cursor += segWidth;
      return rect;
    })
    .join("\n");

  // 2-column x 3-row legend
  const legendItems = langs
    .map((lang, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = col === 0 ? 22 : 216;
      const rightX = col === 0 ? 196 : 390;
      const y = 100 + row * 28;
      const label = lang.name.length > 13 ? `${lang.name.slice(0, 12)}…` : lang.name;
      return `  <rect x="${x}" y="${y - 6}" width="10" height="4" rx="2" fill="${escapeXml(lang.color)}" />
  <text x="${x + 16}" y="${y}" class="sans" font-size="12" font-weight="500" fill="${t.textPrimary}">${escapeXml(label)}</text>
  <text x="${rightX}" y="${y}" text-anchor="end" class="mono" font-size="11" fill="${t.textMuted}">${lang.percent.toFixed(1)}%</text>`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="412" height="198" viewBox="0 0 412 198" fill="none" role="img" aria-label="Top Programming Languages for ${escapeXml(USERNAME)}">
  <defs>
    <linearGradient id="lg-bg-${mode}" x1="0" y1="0" x2="412" y2="198" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${t.bgStart}" />
      <stop offset="100%" stop-color="${t.bgEnd}" />
    </linearGradient>
    <radialGradient id="lg-glow-${mode}" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(52 18) rotate(40) scale(210 130)">
      <stop offset="0%" stop-color="${t.accent}" stop-opacity="${t.glowOpacity}" />
      <stop offset="100%" stop-color="${t.accent}" stop-opacity="0" />
    </radialGradient>
    <clipPath id="lg-clip-${mode}">
      <rect x="0.5" y="0.5" width="411" height="197" rx="12" />
    </clipPath>
    <clipPath id="bar-clip-${mode}">
      <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="4" />
    </clipPath>
    <style>
      .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif; }
      .mono { font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace; }
    </style>
  </defs>

  <g clip-path="url(#lg-clip-${mode})">
    <rect width="412" height="198" fill="url(#lg-bg-${mode})" />
    <rect width="412" height="198" fill="url(#lg-glow-${mode})" />
  </g>
  <rect x="0.5" y="0.5" width="411" height="197" rx="12" stroke="${t.border}" stroke-width="1" />

  <!-- Header -->
  <rect x="20" y="17" width="3" height="14" rx="1.5" fill="${t.accent}" />
  <text x="32" y="27.5" class="mono" font-size="10.5" font-weight="600" fill="${t.textSecondary}" letter-spacing="0.9">TOP LANGUAGES</text>
  <text x="390" y="27.5" text-anchor="end" class="mono" font-size="10.5" fill="${t.textMuted}">BY CODEBASE</text>
  <line x1="1" y1="44" x2="411" y2="44" stroke="${t.divider}" stroke-width="1" />

  <!-- Segmented Language Bar -->
  <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="4" fill="${t.trackBg}" />
  <g clip-path="url(#bar-clip-${mode})">
${segments}
  </g>

  <!-- Language Legend -->
${legendItems}

  <!-- Footer -->
  <text x="20" y="185" class="mono" font-size="9.5" fill="${t.textMuted}">Owned non-fork repositories</text>
  <text x="392" y="185" text-anchor="end" class="mono" font-size="9.5" fill="${t.textMuted}">Top ${langs.length}</text>
</svg>
`;
}

async function main() {
  let stats;
  if (IS_MOCK) {
    console.log("Running in --mock mode for local verification.");
    stats = getMockStats();
  } else {
    try {
      stats = await fetchViaGraphQL();
      if (!stats || stats.totalContributions === 0) {
        console.log("GraphQL returned incomplete contribution data; merging with public fallback...");
        const fallback = await fetchViaPublicFallback();
        stats = {
          ...fallback,
          ...(stats || {}),
          totalContributions: Math.max(stats?.totalContributions || 0, fallback.totalContributions),
          currentStreak: Math.max(stats?.currentStreak || 0, fallback.currentStreak),
          longestStreak: Math.max(stats?.longestStreak || 0, fallback.longestStreak),
          totalRepos: Math.max(stats?.totalRepos || 0, fallback.totalRepos),
          totalStars: Math.max(stats?.totalStars || 0, fallback.totalStars),
          totalPRs: Math.max(stats?.totalPRs || 0, fallback.totalPRs),
          totalIssues: Math.max(stats?.totalIssues || 0, fallback.totalIssues),
          languages: stats?.languages?.length ? stats.languages : fallback.languages,
        };
      }
    } catch (err) {
      console.warn(`GraphQL unavailable (${err.message}); using public API fallback.`);
      stats = await fetchViaPublicFallback();
    }
  }

  await mkdir(OUTPUT_DIR, { recursive: true });

  const files = [
    ["stats-overview-dark.svg", renderOverviewSvg(stats, "dark")],
    ["stats-overview-light.svg", renderOverviewSvg(stats, "light")],
    ["stats-languages-dark.svg", renderLanguagesSvg(stats, "dark")],
    ["stats-languages-light.svg", renderLanguagesSvg(stats, "light")],
  ];

  await Promise.all(
    files.map(([filename, content]) =>
      writeFile(path.join(OUTPUT_DIR, filename), content, "utf8")
    )
  );

  console.log(`Generated ${files.length} stats SVGs in "${OUTPUT_DIR}" for @${USERNAME}:`, {
    contributions: stats.totalContributions,
    longestStreak: stats.longestStreak,
    repos: stats.totalRepos,
    stars: stats.totalStars,
    prs: stats.totalPRs,
    topLanguages: stats.languages.map((l) => `${l.name} (${l.percent.toFixed(1)}%)`),
  });
}

main().catch((err) => {
  console.error("Failed to generate GitHub stats SVGs:", err);
  process.exit(1);
});
