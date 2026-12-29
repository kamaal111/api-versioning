import fs from 'node:fs';

// Keep the public declarations usable without installing the type-only spec.
for (const file of fs.readdirSync('dist').filter(name => name.endsWith('.d.ts'))) {
  const path = 'dist/' + file;
  const source = fs.readFileSync(path, 'utf8');
  fs.writeFileSync(path, source.replaceAll('@standard-schema/spec', './standard-schema.js'));
}

fs.copyFileSync('node_modules/@standard-schema/spec/dist/index.d.ts', 'dist/standard-schema.d.ts');

fs.copyFileSync('node_modules/@standard-schema/spec/LICENSE', 'dist/standard-schema.LICENSE');
