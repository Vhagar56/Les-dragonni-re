import re,unittest,json
from html.parser import HTMLParser
from pathlib import Path
from struct import unpack
ROOT=Path(__file__).resolve().parents[1]
class Head(HTMLParser):
 def __init__(self):super().__init__();self.links=[]
 def handle_starttag(self,tag,attrs):
  a=dict(attrs)
  if tag=='link' and a.get('rel')=='apple-touch-startup-image':self.links.append(a)
class Startup(unittest.TestCase):
 def test_assets_and_media(self):
  ref=None
  for page in ('index.html','chat.html','journal.html'):
   h=Head();src=(ROOT/page).read_text();h.feed(src);self.assertEqual(len(h.links),46)
   self.assertEqual(len(set(x['href'] for x in h.links)),46)
   self.assertTrue('dn-app-startup-theme' in src and 'dn-app-startup-style' in src)
   if ref is None:ref=h.links
   else:self.assertEqual(ref,h.links)
  for x in ref:
   path=ROOT/x['href'].lstrip('/');m=re.fullmatch(r'dn-startup-(\d+)x(\d+)-(\d+)x-(portrait|landscape)\.png',path.name);self.assertIsNotNone(m);w,h,d=int(m[1]),int(m[2]),int(m[3]);orient=m[4]
   b=path.read_bytes();self.assertEqual(b[:8],b'\x89PNG\r\n\x1a\n');self.assertEqual(unpack('>II',b[16:24]),(w*d,h*d) if orient=='portrait' else (h*d,w*d));self.assertLess(len(b),100000);self.assertIn(f'(-webkit-device-pixel-ratio: {d})',x['media']);self.assertIn(f'(orientation: {orient})',x['media'])
  self.assertLess(sum((ROOT/x['href'].lstrip('/')).stat().st_size for x in ref),2500000)
 def test_safe_boot(self):
  manifest=json.loads((ROOT/'manifest.webmanifest').read_text());self.assertEqual(manifest['background_color'],'#142c48');self.assertEqual(manifest['theme_color'],'#142c48');self.assertEqual(manifest['display'],'standalone');self.assertEqual(manifest['start_url'],'/#accueil')
  for f in ('index.html','chat.html','journal.html'):
   s=(ROOT/f).read_text();m=re.search(r'<script id="dn-app-startup-theme">(.*?)</script>',s,re.S);self.assertIsNotNone(m);script=m[1];self.assertIn('window.top!==window.self',script);self.assertIn('if(!installed)return',script);self.assertIn('MIN_VISIBLE=1500, MAX_WAIT=4500, FADE=180',script);self.assertIn("window.addEventListener('pagehide',clear",script);self.assertIn('clearTimeout(safetyTimer)',script);self.assertNotIn('fetch(',script);self.assertNotIn('location.reload',script)
if __name__=='__main__':unittest.main()
