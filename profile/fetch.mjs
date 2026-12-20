#!/usr/bin/env node
// Reads public GitHub data through the GraphQL API and writes profile/data/github.json.
// No GITHUB_TOKEN -> print a friendly message and exit successfully (render.mjs uses sample data).

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.join(here, 'data', 'github.json');
const token = process.env.GITHUB_TOKEN?.trim();

if (!token) {
  console.log('No GITHUB_TOKEN found — skipping GitHub fetch. render.mjs will use sample data.');
  process.exit(0);
}

const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const login = config.githubUsername;
const to = new Date();
const from = new Date(to.getTime() - 365 * 24 * 60 * 60 * 1000);

const query = /* GraphQL */ `
  query Profile($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      login
      name
      avatarUrl
      followers { totalCount }
      starredRepositories { totalCount }
      repositories(
        first: 100
        ownerAffiliations: OWNER
        orderBy: { field: CREATED_AT, direction: DESC }
      ) {
        totalCount
        nodes {
          name
          url
          description
          stargazerCount
          primaryLanguage { name color }
          languages(first: 10) {
            edges { size node { name color } }
          }
        }
      }
      recent: repositories(first: 6, orderBy: { field: PUSHED_AT, direction: DESC }) {
        nodes {
          name
          defaultBranchRef {
            target {
              ... on Commit {
                history(first: 3) {
                  nodes { messageHeadline abbreviatedOid committedDate }
                }
              }
            }
          }
        }
      }
      contributionsCollection(from: $from, to: $to) {
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays { date contributionCount }
          }
        }
      }
    }
  }
`;

const shortDate = (iso) => iso.slice(0, 10);

function computeStreaks(days) {
  let current = 0;
  for (let i = days.length - 1; i >= 0; i -= 1) {
    if (days[i].count > 0) current += 1; else break;
  }
  let longest = 0;
  let longestStart = null;
  let longestEnd = null;
  let run = 0;
  let runStart = null;
  for (const day of days) {
    if (day.count > 0) {
      if (run === 0) runStart = day.date;
      run += 1;
      if (run > longest) {
        longest = run;
        longestStart = runStart;
        longestEnd = day.date;
      }
    } else {
      run = 0;
      runStart = null;
    }
  }
  return { current, longest, longestStart, longestEnd };
}

try {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'ellen-joe-profile-cards',
    },
    body: JSON.stringify({
      query,
      variables: { login, from: from.toISOString(), to: to.toISOString() },
    }),
  });

  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((e) => e.message).join('; '));
  }
  const user = payload.data?.user;
  if (!user) throw new Error(`GitHub returned no user for login "${login}"`);

  const repos = user.repositories.nodes;
  const calendarDays = user.contributionsCollection.contributionCalendar.weeks
    .flatMap((week) => week.contributionDays);
  const days = calendarDays.map((day) => ({ date: shortDate(day.date), count: day.contributionCount }));
  const streaks = computeStreaks(days);

  const languageTotals = new Map();
  for (const repo of repos) {
    for (const edge of repo.languages.edges) {
      const entry = languageTotals.get(edge.node.name) ?? {
        name: edge.node.name,
        color: edge.node.color ?? '#9A0B10',
        size: 0,
      };
      entry.size += edge.size;
      languageTotals.set(edge.node.name, entry);
    }
  }
  const totalSize = [...languageTotals.values()].reduce((sum, l) => sum + l.size, 0);
  const languages = [...languageTotals.values()]
    .map((l) => ({ name: l.name, color: l.color, percent: totalSize ? (l.size / totalSize) * 100 : 0 }))
    .sort((a, b) => b.percent - a.percent)
    .slice(0, 6);

  const seen = new Set();
  const commits = user.recent.nodes
    .flatMap((repo) => repo.defaultBranchRef?.target?.history?.nodes ?? [])
    .map((node) => ({
      hash: node.abbreviatedOid,
      message: node.messageHeadline.trim(),
      date: shortDate(node.committedDate),
    }))
    .filter((commit) => {
      if (seen.has(commit.hash)) return false;
      seen.add(commit.hash);
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);

  const data = {
    source: 'github',
    login: user.login,
    name: user.name,
    totals: {
      commits: user.contributionsCollection.totalCommitContributions,
      prs: user.contributionsCollection.totalPullRequestContributions,
      issues: user.contributionsCollection.totalIssueContributions,
      stars: repos.reduce((sum, repo) => sum + repo.stargazerCount, 0),
      repos: user.repositories.totalCount,
    },
    contributions: {
      total: user.contributionsCollection.contributionCalendar.totalContributions,
      ...streaks,
      days,
    },
    languages,
    commits,
  };

  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`Wrote ${outFile} (${days.length} days, ${commits.length} commits).`);
} catch (error) {
  console.log(`GitHub fetch failed (${error.message}). render.mjs will use sample data.`);
}
