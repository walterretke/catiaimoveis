import Script from "next/script";
import { PixelPageView } from "@/components/PixelPageView";

const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID;

// Roda antes do Pixel, mesmo se o fbevents.js for bloqueado:
// 1) cm_vid: id anônimo do visitante (64 hex aleatórios, 1 ano). Vai como
//    external_id no Pixel e na CAPI, o que melhora a correspondência dos eventos.
// 2) cm_fbc: guarda o clique do anúncio (fbclid) na 1ª página, no formato do
//    Meta, para a CAPI não perdê-lo quando a pessoa navega para outra página.
// Ver /api/meta e src/lib/meta-event.ts.
const VISITANTE_JS = `
try {
  var cmLer = function (n) { var m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]+)')); return m ? m[1] : ''; };
  var cmSeg = location.protocol === 'https:' ? '; Secure' : '';
  var cmVid = cmLer('cm_vid');
  if (!/^[a-f0-9]{64}$/.test(cmVid) && window.crypto && crypto.getRandomValues) {
    var cmB = new Uint8Array(32); crypto.getRandomValues(cmB); cmVid = '';
    for (var i = 0; i < cmB.length; i++) cmVid += ('0' + cmB[i].toString(16)).slice(-2);
  }
  if (cmVid) {
    document.cookie = 'cm_vid=' + cmVid + '; Max-Age=31536000; Path=/; SameSite=Lax' + cmSeg;
    window.__cmVid = cmVid;
  }
  var cmClique = new URLSearchParams(location.search).get('fbclid');
  if (cmClique && /^[\\w-]{1,500}$/.test(cmClique) && cmLer('cm_fbc').split('.').pop() !== cmClique) {
    document.cookie = 'cm_fbc=fb.1.' + Date.now() + '.' + cmClique + '; Max-Age=7776000; Path=/; SameSite=Lax' + cmSeg;
  }
} catch (e) {}
`;

// Páginas públicas. O Meta Pixel fica aqui (e não no layout raiz) para o
// painel /admin não gerar PageView.
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <link rel="preconnect" href="https://connect.facebook.net" />
      {/* Meta Pixel: só PageView aqui. Os outros eventos saem de src/lib/lead.ts */}
      <Script id="meta-pixel" strategy="afterInteractive">
        {`
          ${VISITANTE_JS}
          !function(f,b,e,v,n,t,s)
          {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
          n.callMethod.apply(n,arguments):n.queue.push(arguments)};
          if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
          n.queue=[];t=b.createElement(e);t.async=!0;
          t.src=v;s=b.getElementsByTagName(e)[0];
          s.parentNode.insertBefore(t,s)}(window, document,'script',
          'https://connect.facebook.net/en_US/fbevents.js');
          fbq('init', '${PIXEL_ID}', window.__cmVid ? { external_id: window.__cmVid } : {});
          fbq('track', 'PageView');
        `}
      </Script>
      <noscript>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          height="1"
          width="1"
          style={{ display: "none" }}
          src={`https://www.facebook.com/tr?id=${PIXEL_ID}&ev=PageView&noscript=1`}
          alt=""
        />
      </noscript>
      <PixelPageView />
      {children}
    </>
  );
}
