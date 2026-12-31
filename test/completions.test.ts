import ts from 'typescript-compiler';

function withLanguageService(run: (service: ts.LanguageService, file: string, update: (text: string) => void) => void) {
  const file = import.meta.dirname + '/completion-fixture.ts';

  let source = '';
  const options = { module: ts.ModuleKind.NodeNext, strict: true, target: ts.ScriptTarget.ESNext };

  const service = ts.createLanguageService({
    ...ts.sys,
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    getCompilationSettings: () => options,
    getScriptFileNames: () => [file],
    getScriptVersion: path => (path === file ? source : '1'),
    getScriptSnapshot: path => {
      const text = path === file ? source.replace('|', '') : ts.sys.readFile(path);

      return text !== undefined ? ts.ScriptSnapshot.fromString(text) : undefined;
    },
    getDefaultLibFileName: ts.getDefaultLibFilePath,
  });

  try {
    run(service, file, text => {
      source = text;
    });
  } finally {
    service.dispose();
  }
}

test('hasFeature suggests names from the full history', { timeout: 30000 }, () => {
  withLanguageService((service, file, update) => {
    const source = `import {defineVersions} from '@kamaalio/api-versioning';
        const versions=defineVersions({versions:[{id:1},{id:3,retired:true,features:['automaticRefunds']},{id:7,features:['strictPagination']}]});
        versions.hasFeature(1,'|');`;

    update(source);
    const names = service.getCompletionsAtPosition(file, source.indexOf('|'), {})?.entries.map(entry => entry.name);
    expect(names?.sort()).toEqual(['automaticRefunds', 'strictPagination']);
  });
});

test.each(['defineModel', 'versions.model'])(
  '%s suggests valid arguments at the cursor',
  { timeout: 30000 },
  method => {
    withLanguageService((service, file, update) => {
      let source = '';

      function suggestions(changes: string) {
        const schema = 'z.strictObject({market_price:z.number(),currency:z.string()})';

        const call =
          method === 'versions.model'
            ? `versions.model(${schema},{${changes}})`
            : `defineModel({versions,schema:${schema},changes:{${changes}}})`;

        source = `import {defineVersions,defineModel} from '@kamaalio/api-versioning';
 import {z} from 'zod';
 const versions=defineVersions({versions:[{id:1},{id:2},{id:3}]});
 ${call}`;
        update(source);

        return service
          .getCompletionsAtPosition(file, source.indexOf('|'), {})
          ?.entries.map(entry => entry.name.replaceAll('"', ''))
          .filter(Boolean);
      }

      expect(suggestions('|')).toEqual(['2', '3']);
      expect(suggestions('2:{|}')?.sort()).toEqual(['add', 'change', 'description', 'rename', 'steps']);
      expect(suggestions("3:{add:{field:'|'}}")?.sort()).toEqual(['currency', 'market_price']);
      expect(suggestions("2:{rename:{from:'price',to:'|'}}")).toEqual(
        expect.arrayContaining(['market_price', 'currency']),
      );
      suggestions("2:{rename:{from:'price',to:'market_prize'}}");
      const diagnostics = service.getSemanticDiagnostics(file);
      const typo = diagnostics.find(issue => issue.start === source.indexOf('to:'));
      expect(typo?.messageText).toContain('market_price');
    });
  },
);
