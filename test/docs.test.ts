import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function runExample(file: string, language: string, check: string) {
  const source = fs
    .readFileSync(file, 'utf8')
    .split('```' + language + '\n')[1]
    ?.split('```')[0];

  if (!source) {
    throw new Error('Missing example in ' + file);
  }

  return childProcess
    .execFileSync(process.execPath, ['--input-type=module-typescript'], {
      input: source + '\n' + check,
      encoding: 'utf8',
    })
    .trim();
}

it('serves the README card and validates IDs', () => {
  const output = runExample(
    'README.md',
    'js',
    `
    const card = await app.request('/cards/card-1');
    const invalid = await app.request('/cards/abc');
    const spec = await app.request('/openapi.json');
    console.log(JSON.stringify([card.status, await card.json(), invalid.status, Object.keys((await spec.json()).paths)]));
  `,
  );

  expect(JSON.parse(output)).toEqual([200, { id: 'card-1', name: 'Luffy' }, 400, ['/cards/{cardId}']]);
});

it('streams the documented users', () => {
  const output = runExample('docs/streaming.md', 'ts', "console.log(await (await app.request('/users')).text())");

  expect(JSON.parse(output)).toEqual({ users: [{ id: '1' }, { id: '2' }] });
});

const guides = fs
  .readdirSync('docs')
  .filter(name => name.endsWith('.md'))
  .map(name => 'docs/' + name);

it.each(['README.md', 'CONTRIBUTING.md', 'examples/cards-api/README.md', ...guides])(
  'checks local links in %s',
  file => {
    const markdown = fs.readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
    const broken: string[] = [];

    for (const [, href] of markdown.matchAll(/\]\(([^)]+)\)/g)) {
      if (!href || href.includes('://')) {
        continue;
      }

      const [name, anchor] = href.split('#');
      const target = name ? path.resolve(path.dirname(file), name) : file;

      if (!fs.existsSync(target)) {
        broken.push(href);

        continue;
      }

      if (anchor) {
        const headings = fs.readFileSync(target, 'utf8').match(/^#+ .+$/gm) ?? [];

        const slugs = headings.map(title => {
          return title
            .replace(/^#+ /, '')
            .toLowerCase()
            .replace(/[^\w -]/g, '')
            .replaceAll(' ', '-');
        });

        if (!slugs.includes(anchor)) {
          broken.push(href);
        }
      }
    }

    expect(broken).toEqual([]);
  },
);
