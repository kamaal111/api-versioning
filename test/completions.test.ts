import ts from 'typescript-compiler';

test.each(['defineModel', 'versions.model'])(
  '%s suggests successor versions, operations and fields at the cursor',
  { timeout: 30000 },
  method => {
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

      return service
        .getCompletionsAtPosition(file, source.indexOf('|'), {})
        ?.entries.map(entry => entry.name.replaceAll('"', ''))
        .filter(Boolean);
    }

    try {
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
    } finally {
      service.dispose();
    }
  },
);
