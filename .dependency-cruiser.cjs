module.exports = {
  forbidden: [
    {
      name: 'runtime-dependencies',
      severity: 'error',
      from: {
        path: '^(backend|cloudflare-worker|web)/',
        pathNot: '(\\.test\\.|-fixture\\.|/listener\\.mts$|/next\\.config\\.ts$)',
      },
      to: {
        dependencyTypes: ['npm-dev', 'npm-no-pkg', 'npm-unknown'],
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'data-stores-independent-of-application',
      severity: 'error',
      from: { path: '^backend/data-stores/' },
      to: { path: '^backend/(api|services|queues|workers|entrypoints)/' },
    },
    {
      name: 'services-independent-of-delivery',
      severity: 'error',
      from: { path: '^backend/services/', pathNot: '(\\.test\\.|-fixture\\.)' },
      to: { path: '^backend/(api|workers|entrypoints)/' },
    },
    {
      name: 'no-production-test-imports',
      severity: 'error',
      from: {
        path: '^(backend|cloudflare-worker|web)/',
        pathNot: '(\\.test\\.|-fixture\\.|/listener\\.mts$)',
      },
      to: {
        path: '(^playwright/|\\.test\\.|-fixture\\.|^backend/api/v1/petitions/listener\\.mts$)',
      },
    },
    { name: 'no-cycles', severity: 'error', from: {}, to: { circular: true } },
    {
      name: 'no-unresolved',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true, pathNot: '^bun:' },
    },
    {
      name: 'isolate-browser',
      severity: 'error',
      from: { path: '^web/' },
      to: { path: '^(backend|api|dev|cloudflare-worker)/' },
    },
    {
      name: 'isolate-edge',
      severity: 'error',
      from: { path: '^cloudflare-worker/' },
      to: { path: '^(backend|api|dev|web)/' },
    },
    {
      name: 'isolate-domain',
      severity: 'error',
      from: { path: '^backend/' },
      to: { path: '^(api|web|dev|cloudflare-worker)/' },
    },
  ],
  options: {
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'node', 'default'],
    },
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
  },
}
