# Summarise a V8 .cpuprofile by self time: python3 scripts/hot.py /tmp/prof
import json, glob, collections, sys
f = glob.glob(sys.argv[1] + '/*.cpuprofile')[0]
p = json.load(open(f))
nodes = {n['id']: n for n in p['nodes']}
self = collections.Counter()
for s, d in zip(p['samples'], p['timeDeltas']):
    cf = nodes[s]['callFrame']
    self[(cf['functionName'] or '(anon)') + ' ' + cf['url'].split('/')[-1] + ':' + str(cf['lineNumber'])] += d
tot = sum(self.values())
for k, v in self.most_common(16): print(f"{v/tot*100:5.1f}% {k}")
