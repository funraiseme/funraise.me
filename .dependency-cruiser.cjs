module.exports = {
  forbidden: [
    {name:'no-cycles', severity:'error', from:{}, to:{circular:true}},
    {name:'no-unresolved', severity:'error', from:{}, to:{couldNotResolve:true, pathNot:'^bun:'}},
    {name:'isolate-browser', severity:'error', from:{path:'^web/'}, to:{path:'^(backend|api|dev|cloudflare-worker)/'}},
    {name:'isolate-edge', severity:'error', from:{path:'^cloudflare-worker/'}, to:{path:'^(backend|api|dev|web)/'}},
    {name:'isolate-domain', severity:'error', from:{path:'^backend/'}, to:{path:'^(api|web|dev|cloudflare-worker)/'}}
  ],
  options:{enhancedResolveOptions:{exportsFields:['exports'],conditionNames:['import','node','default']},doNotFollow:{path:'node_modules'},tsPreCompilationDeps:true,tsConfig:{fileName:'tsconfig.json'}}
}
