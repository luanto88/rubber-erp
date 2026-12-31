/* eslint-disable */
// Các cảnh Thu hoạch mủ + Điều xe (SVG thuần) — tách từ cung_cap_dl/mo-phong-thu-hoach-mu.html
/* ===== Tiện ích ===== */
const C=(v,a=0,b=1)=>v<a?a:v>b?b:v,L=(a,b,t)=>a+(b-a)*t,E=t=>{t=C(t);return t*t*(3-2*t)},K=(p,a,b)=>E((p-a)/(b-a)),R=n=>{const x=Math.sin(n*12.9898+78.233)*43758.5453;return x-Math.floor(x)};
const f=n=>Math.round(n*10)/10,rng=n=>[...Array(n).keys()],PI=Math.PI,sin=Math.sin,cos=Math.cos;
const G=(tr,s,o)=>`<g transform="${tr}"${o!=null?` opacity="${f(o*100)/100}"`:''}>${s}</g>`,T=(x,y,s=1,r=0)=>`translate(${f(x)} ${f(y)}) rotate(${f(r)}) scale(${Math.round(s*1000)/1000})`;
const el=(x,y,a,b,c,e='')=>`<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(a)}" ry="${f(b)}" fill="${c}" ${e}/>`;
const P=(d,c,e='')=>`<path d="${d}" fill="${c}" ${e}/>`,ln=(d,c,w,e='')=>`<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${e}/>`;
const rc=(x,y,w,h,r,c,e='')=>`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${r}" fill="${c}" ${e}/>`;
/* khúc tay / chân thon dần */
const cap=(a,b,w1,w2,c,e='')=>{const an=Math.atan2(b[1]-a[1],b[0]-a[0])+PI/2,x=cos(an),y=sin(an);return P(`M${f(a[0]+x*w1)} ${f(a[1]+y*w1)}A${f(w1)} ${f(w1)} 0 0 1 ${f(a[0]-x*w1)} ${f(a[1]-y*w1)}L${f(b[0]-x*w2)} ${f(b[1]-y*w2)}A${f(w2)} ${f(w2)} 0 0 1 ${f(b[0]+x*w2)} ${f(b[1]+y*w2)}Z`,c,e)};
const ik=(a,b,l1,l2,s)=>{let dx=b[0]-a[0],dy=b[1]-a[1],d=Math.hypot(dx,dy),m=(l1+l2)*.998;if(d>m){b=[a[0]+dx/d*m,a[1]+dy/d*m];dx=b[0]-a[0];dy=b[1]-a[1];d=m}const A=(l1*l1-l2*l2+d*d)/(2*d),h=Math.sqrt(Math.max(0,l1*l1-A*A));return[[a[0]+dx/d*A-dy/d*h*s,a[1]+dy/d*A+dx/d*h*s],b]};

let DEFS=`<defs>
<linearGradient id="hv-sky" x2="0" y2="1"><stop stop-color="#fffbe0"/><stop offset=".55" stop-color="#e9f6c8"/><stop offset="1" stop-color="#bfe3a4"/></linearGradient>
<linearGradient id="hv-skyb" x2="0" y2="1"><stop stop-color="#9edcf7"/><stop offset=".7" stop-color="#e9f8f4"/><stop offset="1" stop-color="#fdf8dc"/></linearGradient>
<linearGradient id="hv-soil" x2="0" y2="1"><stop stop-color="#c58a55"/><stop offset=".45" stop-color="#b0713f"/><stop offset="1" stop-color="#8a5230"/></linearGradient>
<linearGradient id="hv-grass" x2="0" y2="1"><stop stop-color="#8ccf7a"/><stop offset="1" stop-color="#4f9e58"/></linearGradient>
<linearGradient id="hv-floor" x2="0" y2="1"><stop stop-color="#a8968a"/><stop offset="1" stop-color="#7d6a5f"/></linearGradient>
<linearGradient id="hv-bark" ><stop stop-color="#6d5a48"/><stop offset=".45" stop-color="#9a8570"/><stop offset=".8" stop-color="#c9b698"/><stop offset="1" stop-color="#efe0b4"/></linearGradient>
<linearGradient id="hv-barkf"><stop stop-color="#7f8a68"/><stop offset="1" stop-color="#c4c79a"/></linearGradient>
<linearGradient id="hv-ray"><stop stop-color="#fff3b0" stop-opacity="0"/><stop offset=".5" stop-color="#fff6c4" stop-opacity=".8"/><stop offset="1" stop-color="#fff3b0" stop-opacity="0"/></linearGradient>
<radialGradient id="hv-sun"><stop stop-color="#fffde8"/><stop offset=".25" stop-color="#fff6b4" stop-opacity=".85"/><stop offset="1" stop-color="#fff0a0" stop-opacity="0"/></radialGradient>
<radialGradient id="hv-lump" cx=".38" cy=".3" r=".8"><stop stop-color="#fffef6"/><stop offset=".55" stop-color="#f3eed2"/><stop offset="1" stop-color="#cfc79c"/></radialGradient>
<radialGradient id="hv-lumpb" cx=".38" cy=".3" r=".8"><stop stop-color="#f7faf0"/><stop offset=".6" stop-color="#dfe8d2"/><stop offset="1" stop-color="#b3c0a2"/></radialGradient>
<linearGradient id="hv-white"><stop stop-color="#cfd8d5"/><stop offset=".3" stop-color="#fff"/><stop offset="1" stop-color="#c3cdca"/></linearGradient>
<linearGradient id="hv-blue"><stop stop-color="#1c5bb0"/><stop offset=".35" stop-color="#4b93e6"/><stop offset="1" stop-color="#164a92"/></linearGradient>
<linearGradient id="hv-blk"><stop stop-color="#0c0f0f"/><stop offset=".35" stop-color="#3a4241"/><stop offset="1" stop-color="#0a0d0d"/></linearGradient>
<linearGradient id="hv-uni"><stop stop-color="#0c4a38"/><stop offset=".6" stop-color="#1a6b52"/><stop offset="1" stop-color="#2b8a69"/></linearGradient>
<linearGradient id="hv-glove" x2="0" y2="1"><stop stop-color="#6cabe6"/><stop offset="1" stop-color="#2f6fb4"/></linearGradient>
<linearGradient id="hv-redb" x2="0" y2="1"><stop stop-color="#f0524e"/><stop offset="1" stop-color="#b3171d"/></linearGradient>
<linearGradient id="hv-roof" x2="0" y2="1"><stop stop-color="#cfd6d6"/><stop offset="1" stop-color="#8f9a9b"/></linearGradient>
<linearGradient id="hv-cab" x2="0" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#d3dcda"/></linearGradient>
<linearGradient id="hv-bed" x2="0" y2="1"><stop stop-color="#2a8a69"/><stop offset="1" stop-color="#155240"/></linearGradient>
<linearGradient id="hv-skin" x1="0" y1="0" x2="1" y2=".5"><stop stop-color="#fbd7b8"/><stop offset=".6" stop-color="#f5c6a2"/><stop offset="1" stop-color="#e3a882"/></linearGradient>
<radialGradient id="hv-blush"><stop stop-color="#f08c78" stop-opacity=".55"/><stop offset="1" stop-color="#f08c78" stop-opacity="0"/></radialGradient>
<linearGradient id="hv-nshade" x2="0" y2="1"><stop stop-color="#b8714c" stop-opacity=".6"/><stop offset="1" stop-color="#b8714c" stop-opacity="0"/></linearGradient>
<linearGradient id="hv-hair" x1="0" y1="0" x2=".5" y2="1"><stop stop-color="#5a3826"/><stop offset=".5" stop-color="#38211a"/><stop offset="1" stop-color="#22130f"/></linearGradient>
<radialGradient id="hv-sft"><stop stop-color="#04261c" stop-opacity=".5"/><stop offset="1" stop-color="#04261c" stop-opacity="0"/></radialGradient>
<radialGradient id="hv-lit"><stop stop-color="#7fd6bd" stop-opacity=".5"/><stop offset="1" stop-color="#7fd6bd" stop-opacity="0"/></radialGradient>
<pattern id="hv-crw" width="26" height="17" patternUnits="userSpaceOnUse"><rect width="26" height="17" fill="#256b3b"/><ellipse cx="7" cy="6" rx="8" ry="5.6" fill="#3a8f50"/><ellipse cx="20" cy="13" rx="8" ry="5.6" fill="#338548"/><ellipse cx="20" cy="-3" rx="8" ry="5.6" fill="#338548"/><ellipse cx="5.500" cy="4" rx="4.500" ry="2.600" fill="#6abf6e"/><ellipse cx="18.500" cy="11" rx="4.500" ry="2.600" fill="#5cb265"/></pattern>
<linearGradient id="hv-pond" x2="1" y2="1"><stop stop-color="#6fa39a"/><stop offset=".5" stop-color="#3f6f66"/><stop offset="1" stop-color="#2f584f"/></linearGradient>
<linearGradient id="hv-rblue" x2="0" y2="1"><stop stop-color="#3f6fd8"/><stop offset="1" stop-color="#6a97f0"/></linearGradient><linearGradient id="hv-rgrey" x2="0" y2="1"><stop stop-color="#a9b6bd"/><stop offset="1" stop-color="#dbe4e8"/></linearGradient>
<linearGradient id="hv-arm" x1="0" y1="0" x2=".5" y2="1"><stop stop-color="#fcdcc0"/><stop offset=".55" stop-color="#f3c19c"/><stop offset="1" stop-color="#d99a74"/></linearGradient>
<linearGradient id="hv-jk" x1="1" y1="0" x2=".2" y2="1"><stop stop-color="#2d8d74"/><stop offset=".3" stop-color="#12614c"/><stop offset="1" stop-color="#073428"/></linearGradient>
<linearGradient id="hv-slv" x1=".9" y1="0" x2=".1" y2="1"><stop stop-color="#1c7a62"/><stop offset=".55" stop-color="#0f5542"/><stop offset="1" stop-color="#06291f"/></linearGradient>
<linearGradient id="hv-crown" x1=".2" y1="0" x2=".8" y2="1"><stop stop-color="#1f7d66"/><stop offset=".5" stop-color="#0d4a39"/><stop offset="1" stop-color="#052a20"/></linearGradient>
<linearGradient id="hv-brim" x1="0" y1="0" x2=".7" y2="1"><stop stop-color="#5fc0a8"/><stop offset=".4" stop-color="#1b7a64"/><stop offset="1" stop-color="#083a2d"/></linearGradient>
<linearGradient id="hv-steel" ><stop stop-color="#8f8a80"/><stop offset=".25" stop-color="#e6e2d8"/><stop offset=".55" stop-color="#a59f94"/><stop offset="1" stop-color="#69645b"/></linearGradient>
<linearGradient id="hv-spt" x2="1" y2=".5"><stop stop-color="#8c9693"/><stop offset=".45" stop-color="#eef3f1"/><stop offset="1" stop-color="#9aa5a1"/></linearGradient>
<image id="hv-lg" width="67" height="150" x="-33.5" y="-75" href="data:image/png;base64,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"/>
</defs>`;

/* ===== Vườn cao su: cây cao, tán khép, nắng xuyên ===== */
const LEAF=['#2f8a4c','#3a9c55','#4fb163','#256f3f','#66c274'];
const blob=(x,y,r,i)=>el(x,y,r*(1+R(i)*.4),r*(.55+R(i+9)*.2),LEAF[i%5]);
function canopy(y,h,n,seed,o=1){return `<g opacity="${o}">`+rng(n).map(i=>blob(-60+R(seed+i)*1720,y+R(seed+i+50)*h,60+R(seed+i+90)*70,i+seed)).join('')+`</g>`}
/* cây: gốc (x,y), cao H, đường kính w */
function tree(x,y,H,w,seed,crown=1,lit=1){const lean=(R(seed)-.5)*w*1.2,tx=x+lean,ty=y-H;let s=P(`M${f(x-w*.62)} ${f(y+w*.12)}Q${f(x-w*.5)} ${f(y-w)} ${f(tx-w*.32)} ${f(ty)}L${f(tx+w*.32)} ${f(ty)}Q${f(x+w*.5)} ${f(y-w)} ${f(x+w*.62)} ${f(y+w*.12)}Z`,lit?'url(#hv-bark)':'url(#hv-barkf)');
 if(lit){s+=rng(9).map(i=>el(x+lean*i/9+(R(seed+i*3)-.6)*w*.6,y-H*(i+.5)/9.5,w*.1+R(i+seed)*w*.12,w*.16,i%2?'#dfe3c2':'#5f6f4e','opacity=".5"')).join('');
 const cy=y-w*4.6;if(w>14)s+=P(`M${f(x-w*.42)} ${f(cy-w*.9)}L${f(x+w*.42)} ${f(cy-w*.4)}V${f(cy+w*.1)}L${f(x-w*.42)} ${f(cy-w*.4)}Z`,'#7a4526')+ln(`M${f(x-w*.42)} ${f(cy-w*.38)}L${f(x+w*.4)} ${f(cy+w*.12)}`,'#fffdf2',w*.09)+P(`M${f(x+w*.12)} ${f(cy+w*.45)}h${f(w*.62)}l${f(-w*.1)} ${f(w*.4)}h${f(-w*.42)}Z`,'#141918')}
 if(crown){s+=ln(`M${f(tx)} ${f(ty+w)}L${f(tx-w*2.4)} ${f(ty-w*2.6)}M${f(tx)} ${f(ty+w)}L${f(tx+w*2.2)} ${f(ty-w*2.4)}`,'#8a7560',w*.32);const r=w*2.5;s+=[[-1.25,-.5],[1.2,-.6],[0,-1.25],[-.75,-1.45],[.75,-1.55],[-1.7,-1],[1.7,-1.05],[0,-.45]].map((q,i)=>el(tx+q[0]*r,ty+q[1]*r,r*(.95+R(seed+i)*.2),r*.62,LEAF[(i+seed)%5])).join('')+el(tx+r*.7,ty-r*1.9,r*.6,r*.2,'#c9efa8','opacity=".75"')+el(tx+r*1.6,ty-r*1.25,r*.4,r*.16,'#d9f5b2','opacity=".7"')}
 return s}
function forest(gy,o={}){const h=gy;let s=rc(-60,-60,1720,gy+80,0,'url(#hv-sky)')+el(1300,20,520,420,'url(#hv-sun)');
 s+=canopy(40,200,34,300,.45);s+=`<g opacity=".5">`+rng(30).map(i=>tree(-20+i*56+R(i)*20,gy-6,h*.86,13+R(i+4)*6,i,0,0)).join('')+`</g>`;
 s+=canopy(-10,190,34,500,.8);s+=rc(-60,gy-14,1720,40,0,'#6fb765');s+=rng(60).map(i=>el(i*28,gy-8+R(i)*8,24,9,LEAF[i%5],'opacity=".7"')).join('');
 if(!o.nomid)s+=rng(11).map(i=>tree(-10+i*162+R(i+20)*40,gy+12+R(i)*10,h*.96,26+R(i+2)*8,i+40,0)).join('');
 s+=canopy(-70,170,30,700);return s}
const groundSoil=(gy,c='soil')=>rc(-60,gy,1720,960-gy,0,`url(#hv-${c})`)+rng(70).map(i=>{const k=R(i+3);return el(R(i)*1600,gy+20+k*(880-gy),6+k*12,2+k*3,['#7d4a26','#d9a066','#9b5c2f','#5f8a3c'][i%4],`opacity=".5" transform="rotate(${f(R(i+7)*40-20)} ${f(R(i)*1600)} ${f(gy+20+k*(880-gy))})"`)}).join('');
/* bóng cây ngả dài + đốm nắng lung linh trên mặt đất */
const shade=(gy)=>`<g opacity=".3">`+rng(9).map(i=>P(`M${i*190+60} ${gy+4}L${i*190-330} 910H${i*190-250}L${i*190+90} ${gy+4}Z`,'#2c2414')).join('')+rng(12).map(i=>el(R(i+60)*1600,gy+60+R(i+61)*(840-gy),150,26,'#2c2414')).join('')+`</g>`;
const dapple=(gy,t,n=34)=>rng(n).map(i=>{const k=R(i+31),y=gy+16+k*(870-gy),o=.22+.3*(.5+.5*sin(t*.9+i*1.7));return el(R(i+11)*1600+sin(t*.5+i)*7,y,16+k*46,3+k*10,'#fff3b0',`opacity="${f(o*100)/100}"`)}).join('');
const rays=(t,o=1,y0=-40)=>`<g transform="translate(0 ${y0}) skewX(-25)">`+rng(8).map(i=>{const w=120+R(i)*150,x=1840-i*240+sin(t*.22+i)*18-w/2,q=(.2+.34*(.5+.5*sin(t*.6+i*2.1)))*o;return rc(x+y0*.46,0,w,960-y0,0,'url(#hv-ray)',`opacity="${f(q*100)/100}"`)}).join('')+`</g>`+rng(16).map(i=>{const q=(t*.03+R(i))%1;return el(R(i+5)*1600-q*60,120+((R(i+8)*700+t*9)%700),2.4,2.4,'#fffbd0',`opacity="${f(sin(q*PI)*.8*10)/10}"`)}).join('');

/* ===== Đồ vật ===== */
const lump=(x,y,r,i=0,rot=0)=>G(T(x,y,1,rot),P(`M${f(-r)} ${f(r*.18)}C${f(-r*1.02)} ${f(-r*.75)} ${f(-r*.45)} ${f(-r*.92)} 0 ${f(-r*.9)}C${f(r*.5)} ${f(-r*.92)} ${f(r*1.04)} ${f(-r*.7)} ${f(r)} ${f(r*.18)}C${f(r*.7)} ${f(r*.52)} ${f(-r*.7)} ${f(r*.52)} ${f(-r)} ${f(r*.18)}Z`,i%3?'url(#hv-lump)':'url(#hv-lumpb)',`stroke="#a89f74" stroke-width="${f(r*.05)}"`)+(r>14?ln(`M${f(-r*.3)} ${f(r*.1)}q${f(r*.3)} ${f(r*.14)} ${f(r*.62)} ${f(-r*.04)}`,'#b9b084',r*.04,'opacity=".7"'):''));
/* đống mủ: đỉnh cong, rộng w cao h */
function mound(x,y,w,h,r,seed){const n=Math.max(3,Math.round(w/r/1.15));let s='';const rows=Math.max(1,Math.round(h/(r*.8)));for(let j=rows;j>=0;j--){const q=j/rows,ww=w*Math.sqrt(Math.max(0,1-q*q*.93)),m=Math.max(1,Math.round(n*ww/w));for(let i=0;i<m;i++)s+=lump(x+(m>1?(i/(m-1)-.5)*(ww-r*1.4):0)+(R(seed+i+j*17)-.5)*r*.4,y-q*h+r*.2,r*(.9+R(seed+i*3+j)*.25),i+j+seed,R(seed+i+j*5)*50-25)}return s}
/* sọt sắt lưới: đáy giữa (x,y), cao ~100 */
function basket(x,y,s,fill=1,rot=0,seed=1){const a=52,b=38,h=88;let q=P(`M${-a} ${-h}L${-b} 0Q0 10 ${b} 0L${a} ${-h}Z`,'#4a3a22','opacity=".22"');
 if(fill>0){const n=Math.ceil(fill*5);for(let j=0;j<n;j++)for(let i=0;i<5;i++)q+=lump((i-2)*(17+j*1.1)+(R(seed+i+j*7)-.5)*5,-7-j*17,11.5,i+j,R(i+j*3+seed)*60-30);if(fill>.85)q+=mound(0,-h-2,92*C((fill-.6)/.4),24,12.5,seed+3)}
 const wy=j=>{const k=j/4;return[L(b,a,k),-h*k]};let m='';for(let j=0;j<4;j++){const[w1,y1]=wy(j),[w2,y2]=wy(j+1);for(let i=0;i<6;i++){const o=j%2?.5:0,x1=(i+o)/6*2-1,x2=(i+.5+o)/6*2-1,x3=(i+1+o)/6*2-1;m+=`M${f(C(x1,-1)*w1)} ${f(y1)}L${f(C(x2,-1,1)*w2)} ${f(y2)}L${f(C(x3,-1,1)*w1)} ${f(y1)}`}}
 q+=ln(m,'#3a3026',1.7,'opacity=".85"');q+=ln(`M${-a} ${-h}Q0 ${-h+14} ${a} ${-h}M${-b} 0Q0 10 ${b} 0M-46 -46Q0 -34 46 -46`,'#2b241d',3.6)+ln(`M${-a} ${-h}L${-b} 0M${a} ${-h}L${b} 0M-18 ${-h+6}L-13 4M18 ${-h+6}L13 4`,'#2b241d',2.8)+(fill<.85?ln(`M${-a} ${-h}Q0 ${-h-14} ${a} ${-h}`,'#2b241d',2.6):'');return G(T(x,y,s,rot),q)}
function bucket(x,y,s,fill=1,rot=0,c='white',seed=2){let q='';if(fill>0)q+=mound(0,-74,62*fill,20*fill,13,seed);else q+=el(0,-76,38,9,'#8d9a96');q+=P('M-38 -76L-30 0Q0 9 30 0L38 -76Q0 -62 -38 -76Z',`url(#hv-${c})`,'stroke="#8a9793" stroke-width="1.4"')+ln('M-38.500 -74Q0 -60 38.500 -74',c=='white'?'#f4f8f6':'#7db4f0',6)+ln('M-37 -66Q0 -52 37 -66',c=='white'?'#d8434a':'#123f7d',2.4)+ln('M-37 -72Q0 -22 37 -72','#6b7774',2);return G(T(x,y,s,rot),q)}

DEFS=DEFS.replace('</defs>',[1,4,7,12].map((q,i)=>`<g id="hv-bk${i}">${basket(0,0,1,1,0,q)}</g>`).join('')+`<g id="hv-ld">${P('M22 -250Q60 -318 262 -326T502 -250V-190H22Z','#d9cfa6')+mound(262,-258,484,68,8,55)}</g></defs>`);
const pile=(list)=>list.sort((a,b)=>a[1]-b[1]).map((q,i)=>el(q[0],q[1]+3,46*q[2],7*q[2],'#1f1408','opacity=".4"')+`<use href="#hv-bk${i%4}" transform="${T(q[0],q[1],q[2])}"/>`).join(''),rowB=(x0,x1,y,n,c)=>rng(n).map(i=>[L(x0,x1,n>1?i/(n-1):0)+(R(i+y)-.5)*14,y+(R(i+x0)-.5)*10,c]);
/* ===== Công nhân: áo xanh, mũ xanh logo trắng, ủng ===== */
function person(o){const s=o.s||1,d=o.dir||1,hp=o.hip||[o.x,o.y-135*s],le=(o.lean||0)*PI/180*d,sh=[hp[0]+sin(le)*92*s,hp[1]-cos(le)*92*s],nk=[hp[0]+sin(le)*104*s,hp[1]-cos(le)*104*s];
 const ft=o.feet||[[o.x-20*s*d,o.y],[o.x+22*s*d,o.y]],sk=o.skin||'#d9a071',gl=o.glove?'url(#hv-glove)':sk,top=o.top||'url(#hv-uni)',pan=o.pants||'#155943',bt=o.boot||'#b83236';
 const h1=o.hand||[sh[0]+12*s*d,sh[1]+100*s],h2=o.hand2||h1;
 const leg=(q,dk)=>{const an=[q[0],q[1]-16*s],k=ik(hp,an,62*s,60*s,-d);return cap(hp,k[0],17*s,13.5*s,pan)+cap(k[0],k[1],13.5*s,11*s,pan)+cap([L(k[0][0],k[1][0],.45),L(k[0][1],k[1][1],.45)],k[1],12.5*s,11.5*s,bt)+G(`translate(${f(k[1][0])} ${f(k[1][1])}) scale(${f(d*s*100)/100} ${f(s*100)/100})`,P('M-12 -4H11C13 4 27 5 29 12Q29 17 24 17H-10Q-13 16 -12 -4Z',bt)+rc(-12,14,41,4,2,'#3c1517'))+ln(`M${f(k[0][0]-9*s)} ${f(k[0][1]-6*s)}q${f(9*s)} ${f(6*s)} ${f(17*s)} 0M${f(L(hp[0],k[0][0],.4)-10*s)} ${f(L(hp[1],k[0][1],.4))}q${f(8*s)} ${f(5*s)} ${f(14*s)} ${f(-2*s)}`,'#06281e',1.5*s,'opacity=".45"')+(dk?cap(hp,k[0],17*s,13.5*s,'#062a20','opacity=".28"')+cap(k[0],k[1],13.5*s,11*s,'#062a20','opacity=".28"'):'')};
 const arm=(h,dk)=>{const k=ik(sh,h,54*s,52*s,o.bend?o.bend*d:d),m=[L(k[0][0],k[1][0],.55),L(k[0][1],k[1][1],.55)];return cap(k[0],k[1],8.5*s,6.5*s,sk)+cap(k[0],m,10.5*s,9.5*s,dk?'#0e503c':'#1f7a5c')+cap(sh,k[0],14*s,10.5*s,dk?'#0e503c':'#1f7a5c')+(()=>{const a=Math.atan2(k[1][1]-k[0][1],k[1][0]-k[0][0]),u=[cos(a),sin(a)],n=[-u[1],u[0]],q=(i,j)=>[k[1][0]+(u[0]*i+n[0]*j)*s,k[1][1]+(u[1]*i+n[1]*j)*s];return cap(q(-4,0),q(6,0),7*s,7.5*s,gl)+[-4.6,-1.3,2,5].map((j,i)=>cap(q(8,j),q(16-Math.abs(i-1.4)*1.6,j*.9),2.4*s,1.9*s,gl,`stroke="#9c6440" stroke-width="${f(.5*s)}"`)).join('')+cap(q(1,-6),q(9,-9.5),2.7*s,2.1*s,gl)+(dk?'':ln(`M${f(L(sh[0],k[0][0],.75))} ${f(L(sh[1],k[0][1],.75)-6*s)}q${f(5*s*d)} ${f(6*s)} ${f(-1*s*d)} ${f(12*s)}M${f(L(k[0][0],m[0],.6))} ${f(L(k[0][1],m[1],.6)-5*s)}l${f(3*s)} ${f(10*s)}`,'#0b4a37',1.4*s,'opacity=".7"'))})()};
 const px=[cos(le),sin(le)],pt=(a,u)=>`${f(a[0]+px[0]*u*s*d)} ${f(a[1]+px[1]*u*s*d)}`;
 const body=P(`M${pt([hp[0],hp[1]+12*s],-21)}Q${pt([L(hp[0],sh[0],.5),L(hp[1],sh[1],.5)],-29)} ${pt([sh[0],sh[1]-2*s],-23)}Q${pt([nk[0],nk[1]],-8)} ${pt([sh[0],sh[1]-3*s],17)}Q${pt([L(hp[0],sh[0],.6),L(hp[1],sh[1],.6)],27)} ${pt([hp[0],hp[1]+12*s],21)}Z`,top)+ln(`M${pt([sh[0],sh[1]+8*s],14)}L${pt([hp[0],hp[1]],19)}`,'#0b4231',1.6*s,'opacity=".6"')+ln(`M${pt([L(hp[0],sh[0],.35),L(hp[1],sh[1],.35)],-22)}Q${pt([L(hp[0],sh[0],.28),L(hp[1],sh[1],.28)],-4)} ${pt([L(hp[0],sh[0],.4),L(hp[1],sh[1],.4)],10)}M${pt([L(hp[0],sh[0],.12),L(hp[1],sh[1],.12)],-18)}Q${pt([L(hp[0],sh[0],.1),L(hp[1],sh[1],.1)],0)} ${pt([L(hp[0],sh[0],.2),L(hp[1],sh[1],.2)],14)}M${pt([L(hp[0],sh[0],.9),L(hp[1],sh[1],.9)],-12)}Q${pt([L(hp[0],sh[0],.75),L(hp[1],sh[1],.75)],-14)} ${pt([L(hp[0],sh[0],.6),L(hp[1],sh[1],.6)],-22)}`,'#06281e',1.6*s,'opacity=".45"')+P(`M${pt([sh[0],sh[1]-10*s],-9)}L${pt([sh[0],sh[1]+6*s],2)}L${pt([sh[0],sh[1]-6*s],17)}L${pt([nk[0],nk[1]-2*s],6)}Z`,o.top?'#fff3':'#2b8a69')+el(L(hp[0],sh[0],.72)+px[0]*8*s*d,L(hp[1],sh[1],.72)+px[1]*8*s*d,5*s,5*s,'#f3faf5','opacity=".9"');
 const cc=o.cap||'#14624a',hd=G(`translate(${f(nk[0])} ${f(nk[1])}) scale(${f(d*s*100)/100} ${f(s*100)/100}) rotate(${f((o.lean||0)*.55+(o.nod||0))}) scale(.9)`,cap([0,4],[2,-12],8,8,sk)+(o.woman?P('M-20 -30Q-27 -14 -17 -4Q-10 -8 -10 -24Z','#2a1a12')+el(-21,-20,8,9,'#2a1a12'):P('M-17 -34Q-19 -18 -11 -13L-6 -30Z','#221710'))+P('M-15 -34Q-17 -10 -2 -7Q9 -4 15 -10Q18 -14 17 -19L21.500 -22Q22 -24 18 -28L17 -40H-14Z',sk)+el(-7,-23,3.6,5,'#c98d5f')+el(11,-26,1.7,2.1,'#221710')+ln('M7.500 -31.500q4 -2.500 7 -.5','#3a2417',1.6)+ln('M9 -14q4 2.500 7.500 -.5','#8c4530',1.6)+P('M-18 -34Q-19 -56 1 -57Q19 -57 19 -36L19 -34Q34 -33 39 -28Q28 -29 18 -30Q0 -34 -18 -31Z',cc)+P('M18 -34Q34 -33 39 -28Q28 -29 17 -30Z','#0b3d2e')+el(9,-45,7.5,8.5,'#fff')+`<use href="#hv-lg" transform="translate(9 -45) scale(${.088*d} .088)"/>`+ln('M-3 -56Q-9 -46 -8 -34','#0008',.8)+P('M-13 -30Q-14 -14 -4 -8Q-9 -20 -6 -32Z','#7d4527','opacity=".28"')+ln('M8.500 -21q4 1 5.500 -1','#b97a55',1.1));
 return arm(h2,1)+leg(ft[0],1)+leg(ft[1],0)+(o.mid||'')+body+hd+(o.inhand||'')+(o.noFront?'':arm(h1,0))}
const step=(x,y,s,ph,d)=>[[x+sin(ph)*34*s*d,y-Math.max(0,cos(ph))*16*s],[x-sin(ph)*34*s*d,y-Math.max(0,-cos(ph))*16*s]];

/* ===== Xe máy (quay đầu phải), gốc = giữa 2 bánh trên mặt đất ===== */
const wheel=(x,y,r,a)=>el(x,y,r,r,'#1d1f1f')+el(x,y,r*.78,r*.78,'#c9b79c')+el(x,y,r*.74,r*.74,'#6d5f50','opacity=".55"')+G(T(x,y,1,a),ln(rng(9).map(i=>`M0 0L${f(cos(i*.698)*r*.75)} ${f(sin(i*.698)*r*.75)}`).join(''),'#e6e2d8',1.5))+el(x,y,r*.2,r*.2,'#8f9594')+el(x,y,r*.08,r*.08,'#333');
function moto(a){return wheel(-92,-42,42,a)+ln('M-92 -42L-30 -52M96 -42L74 -118','#83898a',7)+ln('M-92 -44L-70 -96','#5b6163',5)
 +P('M-42 -66H22L30 -40Q0 -26 -34 -38Z','#6b7375')+el(-6,-50,17,15,'#8f9799')+el(-6,-50,8,8,'#5c6365')+ln('M10 -34H-96','#9aa2a3',8)+ln('M-40 -34H-100','#c9cfcf',5)
 +wheel(96,-42,42,a)+P('M54 -72Q66 -104 104 -94Q136 -82 142 -56Q120 -84 96 -82Q74 -80 66 -62Z','url(#hv-redb)')
 +P('M-118 -102Q-104 -88 -60 -84L-22 -66H26L58 -78L76 -146Q82 -158 72 -160L56 -152L34 -92L10 -86Q-8 -104 -40 -108Q-90 -112 -118 -102Z','url(#hv-redb)')+P('M56 -152L74 -160Q98 -156 104 -134Q92 -120 78 -120L64 -100Z','#c81f25')+el(92,-137,11,8.5,'#fff7d6','stroke="#8d1217" stroke-width="2"')
 +P('M-116 -110Q-60 -126 -6 -106Q4 -98 -4 -96Q-60 -108 -112 -100Z','#1b1e1e')+ln('M70 -158L62 -178L48 -180','#2a2e2e',5)+el(48,-180,6,4,'#111')+ln('M64 -176L70 -196','#555',2.4)+el(72,-200,8,5,'#333')}
/* người lái */
const rider=(x,y,s,o)=>person({s:s*.86,dir:1,hip:[x-34*s,y-126*s],lean:12,hand:[x+48*s,y-181*s],hand2:[x+54*s,y-184*s],feet:[[x+4*s,y-28*s],[x+10*s,y-26*s]],...o});
function bike2(x,y,s,t){const b=sin(t*11)*1.4;return el(x,y+4,190*s,14*s,'#2c1c0c','opacity=".35"')+G(T(x,y+b,s),basket(-150,-62,1.06,1,-3,9)+moto(t*420)+ln('M-196 -112H-30M-120 -112V-60M-34 -108V-60','#3a3026',5))+rider(x,y+b,s,{})+G(T(x,y+b,s),basket(-68,-32,1.16,1,2,21)+ln('M-190 -140H-14','#3a3026',5))}
/* xe tự chế: đầu xe máy đỏ + thùng khung sắt đỏ cam 2 bên và phía sau */
function trike(x,y,s,t){const b=sin(t*10+1)*1.5,c='#e2573f';let q=wheel(-250,-40,40,t*420);
 let cage=mound(-212,-118,250,56,17,33)+P('M-340 -122H-86V-46H-340Z','#7a2b1d','opacity=".35"')+bucket(-292,-44,1.05,.9,0,'blue',4)+bucket(-206,-44,1.05,.9,0,'blue',5)+bucket(-128,-44,.98,.9,0,'white',6);
 cage+=ln('M-172 -110L-150 -196M-156 -110L-124 -188','#c69a5c',7);
 cage+=[-120,-92,-66,-42].map(v=>ln(`M-344 ${v}H-82`,c,7)).join('')+[-344,-280,-214,-148,-82].map(v=>ln(`M${v} -122V-40`,'#c4412c',7)).join('')+ln('M-344 -40H-60L-20 -56','#8f2f20',9);
 return el(x-80*s,y+4,300*s,15*s,'#2c1c0c','opacity=".35"')+G(T(x,y+b,s),q+moto(t*420))+rider(x,y+b,s,{cap:'#2f6fb4',top:'#8a4a3c',pants:'#29332f'})+G(T(x,y+b,s),cage+wheel(-206,-36,36,t*460))}

/* ===== Xe 15B nhìn ngang (đầu quay phải); gốc = đuôi xe trên mặt đất, dài ~760 ===== */
/* bạt che thùng: tp 0..1, kéo từ sau cabin ra đuôi xe, mép còn lại cuộn thành ống */
function tarp(tp){if(tp<=0)return'';const x0=L(530,-8,tp),top=x=>-296-44*Math.pow(sin(PI*C((x+8)/538)),.7),xs=rng(25).map(i=>L(x0,530,i/24)),low=x=>-222+4*sin(x*.075);
 let s=P('M'+xs.map(x=>f(x)+' '+f(top(x))).join('L')+'L'+[...xs].reverse().map(x=>f(x)+' '+f(low(x))).join('L')+'Z','#2f74b8','stroke="#1b4a7c" stroke-width="3" stroke-linejoin="round"');
 s+=P('M'+xs.map(x=>f(x)+' '+f(top(x)+4)).join('L')+'L'+[...xs].reverse().map(x=>f(x)+' '+f(top(x)+20)).join('L')+'Z','#7fb4e6','opacity=".55"');
 s+=rng(7).map(i=>i*86+5).filter(v=>v>x0+6&&v<526).map(v=>ln(`M${v} ${f(top(v)+4)}V${f(low(v)-3)}`,'#235d98',4,'opacity=".6"')+(v==177||v==263?'':ln(`M${v+12} ${f(low(v)-4)}L${v+34} -154M${v+56} ${f(low(v+56)-4)}L${v+34} -154`,'#f1e6c8',3))).join('');
 return s+(tp<1?el(x0,top(x0)+8,15,17,'#245f9c','stroke="#17406b" stroke-width="3"')+el(x0,top(x0)+8,7,8,'#5f9bd4')+ln(`M${f(x0)} ${f(top(x0)+20)}V-226`,'#1b4a7c',5):'')}
function truck(x,y,load,a,men='',tp=0){const w=q=>{const r=58;return el(q,-r,r,r,'#1b1e1e')+el(q,-r,33,33,'#c9d2cf')+el(q,-r,28,28,'#7d8885')+G(T(q,-r,1,a),rng(6).map(i=>el(cos(i*1.047)*18,sin(i*1.047)*18,4.4,4.4,'#e9efed')).join(''))+el(q,-r,8,8,'#39403e')};
 return el(x+380,y+4,430,20,'#1f1408','opacity=".4"')+G(T(x,y),rc(10,-112,730,26,4,'#2a302e')+(load>0?`<use href="#hv-ld" y="${f(L(64,0,load))}"/>`:'')+men
 +P('M0 -152H524V-112H0Z','#103f31')+rc(0,-268,524,122,5,'url(#hv-bed)')+[-240,-208,-176].map(v=>rc(6,v,512,13,3,'#c59a63','stroke="#7d5a2f" stroke-width="1.5"')).join('')+rng(7).map(i=>rc(i*86,-272,10,132,2,'#0d3a2d')).join('')+rc(216,-206,92,44,6,'#fff')+`<text x="262" y="-174" text-anchor="middle" font-size="32" font-weight="800" fill="#11332a">15B</text>`+tarp(tp)
 +P('M540 -112V-300Q540 -318 560 -318H668Q690 -318 700 -296L738 -196Q760 -190 760 -170V-112Z','url(#hv-cab)','stroke="#93a5a0" stroke-width="3"')+P('M612 -296H662Q676 -296 682 -282L712 -200H612Z','#a9dbe8','stroke="#4f6b72" stroke-width="3"')+P('M626 -288H652L628 -206H616Z','#fff','opacity=".45"')+rc(556,-292,42,88,5,'#a9dbe8','stroke="#4f6b72" stroke-width="3"')+ln('M604 -310V-120M560 -168H604','#a7b5b1',2.5)+rc(728,-168,30,24,5,'#fff2a8','stroke="#a98b2c" stroke-width="2"')+rc(700,-122,66,20,5,'#3a4441')+rc(612,-172,26,6,3,'#5b6865')+w(112)+w(236)+w(640))}
/* xe 15B nhìn thẳng mặt trước: gốc = giữa đầu xe trên mặt đất, rộng 240 */
const front=()=>el(0,0,150,14,'#1f1408','opacity=".5"')+rc(-104,-64,40,66,8,'#171a1a')+rc(64,-64,40,66,8,'#171a1a')+rc(-122,-330,244,120,8,'url(#hv-bed)')+[-318,-286].map(v=>rc(-116,v,232,14,3,'#c59a63')).join('')+P('M-108 -70V-206L-92 -290Q-90 -302 -76 -302H76Q90 -302 92 -290L108 -206V-70Z','url(#hv-cab)','stroke="#8ea09b" stroke-width="3"')+P('M-94 -206L-80 -286H80L94 -206Z','#a9dbe8','stroke="#4f6b72" stroke-width="4"')+P('M-70 -212L-56 -280H-20L-42 -212Z','#fff','opacity=".4"')+ln('M-60 -208L-8 -226M16 -208L66 -226','#2b3533',4)+el(42,-226,17,19,'#4a3226','opacity=".55"')+rc(-62,-190,124,38,6,'#1c3a32')+[-180,-170,-160].map(v=>rc(-54,v,108,4,2,'#5e7a71')).join('')+rc(-104,-146,40,28,7,'#fff6bd','stroke="#a98b2c" stroke-width="3"')+rc(64,-146,40,28,7,'#fff6bd','stroke="#a98b2c" stroke-width="3"')+rc(-116,-100,232,34,7,'#39433f')+rc(-40,-98,80,30,4,'#fff')+`<text y="-75" text-anchor="middle" font-size="25" font-weight="800" fill="#11332a">15B</text>`+rc(-136,-262,16,48,5,'#2b3431')+rc(120,-262,16,48,5,'#2b3431');

/* ===== Nhà đội: mái tôn, cột sắt, nền ===== */
function shed(gy){let s=forest(gy-60)+rc(-60,gy-60,1720,70,0,'url(#hv-soil)')+rc(-60,gy,1720,960-gy,0,'url(#hv-floor)')+rng(26).map(i=>el(R(i+2)*1600,gy+20+R(i+3)*(870-gy),60+R(i)*90,5+R(i)*8,i%3?'#8d5a3a':'#d9d2c4',`opacity="${i%3?.28:.25}"`)).join('');
 s+=[150,820,1490].map(x=>rc(x-9,150,18,gy-150+6,3,'#5d6a69')+rc(x+3,150,5,gy-150,2,'#9fb0ae')+rc(x-20,gy-2,40,12,3,'#8c8178')).join('');
 s+=P('M-60 -60H1660V96L820 150L-60 96Z','url(#hv-roof)')+rng(46).map(i=>{const x=-60+i*38;return ln(`M${x} -60L${f(820+(x-820)*1.02)} ${f(150-Math.abs(x-820)*.0632)}`,'#7b8788',2.4,'opacity=".6"')}).join('')+ln('M-60 100L820 154L1660 100','#4d5958',12)+ln('M150 150L320 122M150 150L60 104M820 168L660 142M820 168L980 142M1490 150L1330 122','#5d6a69',7);
 s+=P('M-60 88L820 142L1660 88V118L820 172L-60 118Z','#2b78cf')+rng(44).map(i=>{const x=-50+i*39;return ln(`M${x} ${f(142-Math.abs(x-820)*.0613)}v28`,'#1b5aa3',2.4)}).join('');
 s+=rc(686,196,268,46,8,'#12382b','stroke="#fff" stroke-width="3"')+`<text x="820" y="227" text-anchor="middle" font-size="24" font-weight="700" fill="#fff">NHÀ ĐỘI 1 · ĐIỂM E1</text>`+ln('M740 172V196M900 172V196','#5d6a69',4);return s}
const dial=(r,v)=>el(0,0,r,r,'#fff','stroke="#cfd8d4" stroke-width="3"')+ln(rng(25).map(i=>{const a=i/25*2*PI-PI/2,q=i%5?.86:.76;return`M${f(cos(a)*r*q)} ${f(sin(a)*r*q)}L${f(cos(a)*r*.94)} ${f(sin(a)*r*.94)}`}).join(''),'#1d2b26',r*.03)+(r>60?rng(5).map(i=>{const a=i/5*2*PI-PI/2;return`<text x="${f(cos(a)*r*.6)}" y="${f(sin(a)*r*.6+r*.06)}" text-anchor="middle" font-size="${f(r*.17)}" font-weight="600" fill="#1d2b26">${i*20}</text>`}).join(''):'')+G(`rotate(${f(v*3.6)})`,P(`M${-r*.04} ${r*.16}L0 ${-r*.82}L${r*.04} ${r*.16}Z`,'#d42a2a'))+el(0,0,r*.08,r*.08,'#222');
/* cân đồng hồ xanh trên khung sắt */
const scale=(x,y,v,back,d=0)=>back?G(T(x,y),rc(-9,-330,18,326,4,'#dfe6e3','stroke="#93a19c" stroke-width="2"')+G(`translate(0 ${f(-440+d*.35)})`,el(0,0,132,132,'#1e8a55','stroke="#0f5a36" stroke-width="6"')+dial(114,v)+rc(-104,112,208,50,12,'#12382b','stroke="#fff" stroke-width="2.5"')+`<text y="147" text-anchor="middle" font-size="29" font-weight="700" fill="#fff">Số thô ${Math.max(0,Math.round(v))} kg</text>`)):G(T(x,y),rc(-96,-10,192,14,4,'#6d7a76','stroke="#4d5a56" stroke-width="2"')+[-58,0,58].map(q=>{const a=-50+d,h=(-10-a)/6;return ln(`M${q-9} ${f(a)}`+rng(6).map(i=>`L${q+(i%2?-9:9)} ${f(a+h*(i+1))}`).join(''),'#39443f',4)}).join('')+G(`translate(0 ${f(d)})`,rc(-100,-64,200,15,5,'#b9c4c0','stroke="#6d7a76" stroke-width="2.5"')+rc(-100,-64,200,5,2,'#eef3f1')));

/* ===== Nhìn từ trên cao: lô vuông đường lô vuông góc ===== */
const Q=(u,v,z=0)=>[u-.1*v,.72*v-z],pg=(a,c,e='')=>P('M'+a.map(q=>f(q[0])+' '+f(q[1])).join('L')+'Z',c,e),flat=(u,v,w,d,c,e,z=0)=>pg([Q(u,v,z),Q(u+w,v,z),Q(u+w,v+d,z),Q(u,v+d,z)],c,e);
function lot(u,v,w,d,i=0,h=12){const n=Math.round(w/17);return flat(u+8,v+12,w+6,d+8,'#1c2a12','opacity=".4"')+pg([Q(u,v+d,0),Q(u+w,v+d,0),Q(u+w,v+d,h),Q(u,v+d,h)],'#1f4d2b')+rng(Math.round(w/12)).map(k=>{const a=Q(u+4+k*12,v+d,0);return ln(`M${f(a[0])} ${f(a[1])}v${-h}`,'#8d7a5c',1.8,'opacity=".75"')}).join('')+flat(u,v,w,d,'url(#hv-crw)','',h)+(i%3?flat(u,v,w,d,i%3==1?'#b9e07a':'#0c3a1e','opacity=".1"',h):'')+rng(n).map(k=>{const a=Q(u+w*(k+.5)/n,v+d,h);return el(a[0],a[1]+2,11,7,LEAF[(k+i)%4])+el(a[0]-2,a[1]-1,5.500,3,'#6abf6e')}).join('')}
/* nhà xưởng mái dốc, đòn dông theo chiều dài */
function hall(u,v,w,d,h,rf,roof,o={}){const a=(x,y,z)=>Q(x,y,z),m=v+d/2,t=h+rf;let s=flat(u+10,v+10,w+16,d+16,'#241a0e','opacity=".35"');
 s+=pg([a(u,v+d,0),a(u+w,v+d,0),a(u+w,v+d,h),a(u,v+d,h)],o.wall||'#dfe6e4')+(o.open?rng(Math.round(w/22)).map(k=>pg([a(u+4+k*22,v+d,0),a(u+20+k*22,v+d,0),a(u+20+k*22,v+d,h*.8),a(u+4+k*22,v+d,h*.8)],'#3b4745')).join(''):rng(Math.round(w/26)).map(k=>pg([a(u+7+k*26,v+d,h*.35),a(u+19+k*26,v+d,h*.35),a(u+19+k*26,v+d,h*.75),a(u+7+k*26,v+d,h*.75)],'#7fa9bd')).join(''));
 s+=pg([a(u+w,v+d,0),a(u+w,v,0),a(u+w,v,h),a(u+w,m,t),a(u+w,v+d,h)],'#b9c4c2')+pg([a(u-3,v-3,h),a(u+w+3,v-3,h),a(u+w+3,m,t),a(u-3,m,t)],roof[1])+pg([a(u-3,m,t),a(u+w+3,m,t),a(u+w+3,v+d+5,h-1),a(u-3,v+d+5,h-1)],roof[0]);
 s+=ln(rng(Math.round(w/8)).map(k=>{const p=a(u+k*8,m,t),q=a(u+k*8,v+d+5,h-1);return`M${f(p[0])} ${f(p[1])}L${f(q[0])} ${f(q[1])}`}).join(''),'#0f2a4a',.7,'opacity=".3"')+(o.sky?rng(Math.round(w/34)).map(k=>{const y0=m+d*.14,z=y=>L(t,h,(y-m)/(d/2));return pg([a(u+12+k*34,y0,z(y0)),a(u+24+k*34,y0,z(y0)),a(u+24+k*34,y0+d*.22,z(y0+d*.22)),a(u+12+k*34,y0+d*.22,z(y0+d*.22))],'#f2f8ff','opacity=".75"')}).join(''):'');
 const p=a(u-3,m,t),q=a(u+w+3,m,t);return s+ln(`M${f(p[0])} ${f(p[1])}L${f(q[0])} ${f(q[1])}`,'#fff',2,'opacity=".7"')}
const RB=['url(#hv-rblue)','#2f57b5'],RG=['url(#hv-rgrey)','#8b9aa2'];
function pondF(u,v,w,d){return flat(u-9,v-9,w+18,d+18,'#c79a69')+flat(u-3,v-3,w+6,d+6,'#6d4c30')+flat(u,v,w,d,'url(#hv-pond)')+flat(u+w*.1,v+d*.2,w*.35,4,'#d8f0ea','opacity=".45"')+flat(u+w*.45,v+d*.55,w*.4,3,'#d8f0ea','opacity=".35"')}
/* nhà máy theo ảnh chụp từ trên cao */
function plant(){const u=690,v=690;let s=flat(u-2,v-2,628,628,'#c9a071')+flat(u+10,v+150,190,330,'#d3b083')+rng(50).map(i=>{const a=Q(u+R(i)*620,v+R(i+9)*620);return el(a[0],a[1],5+R(i+3)*16,2+R(i+4)*5,['#b98a58','#dcbc8f','#9aa35c'][i%3],'opacity=".5"')}).join('');
 s+=flat(u+205,v+128,400,150,'#cfd2cc')+flat(u+215,v+290,390,240,'#8f9290')+flat(u+430,v+290,28,320,'#7f8381')+flat(u+10,v+560,620,34,'#8f9290')+flat(u+596,v+520,60,44,'#8f9290');
 s+=pondF(u+96,v+24,58,70)+pondF(u+204,v+20,52,58)+pondF(u+278,v+22,124,66)+pondF(u+424,v+24,130,68)+pondF(u+24,v+132,76,52);
 s+=hall(u+232,v+150,330,66,24,17,RB,{sky:1})+[300,336,370].map(k=>hall(u+k,v+240,22,18,11,6,RB)).join('');
 s+=hall(u+20,v+250,30,24,12,7,RB)+[0,1,2,3].map(k=>{const a=Q(u+168+k*11,v+372+k*7);return P(`M${f(a[0]-26)} ${f(a[1])}Q${f(a[0]-6)} ${f(a[1]-22)} ${f(a[0]+26)} ${f(a[1])}Z`,['#c98a4a','#b5763a'][k%2])}).join('');
 s+=hall(u+214,v+312,336,76,27,17,RG,{open:1})+hall(u+214,v+392,336,82,27,18,RG,{open:1,sky:1});
 /* khu văn phòng, vườn */
 s+=[0,1].map(k=>flat(u+566,v+300+k*92,62,72,'#4fa24e')+rng(5).map(j=>flat(u+570,v+306+k*92+j*13,54,5,'#2f7a38','',5)).join('')).join('')+hall(u+572,v+366,50,20,13,7,RB);
 s+=[[250,540],[330,536],[400,542],[96,534]].map((q,i)=>hall(u+q[0],v+q[1]-14,i?46:60,20,13,7,RB)).join('');
 /* cột bồn + cổng */
 const t=Q(u+180,v+300);s+=ln(`M${f(t[0]-9)} ${f(t[1])}V${f(t[1]-44)}M${f(t[0]+9)} ${f(t[1])}V${f(t[1]-44)}`,'#7d8886',3)+rc(t[0]-14,t[1]-68,28,28,4,'url(#hv-white)');
 const g1=Q(u+630,v+514),g2=Q(u+630,v+574);s+=ln(`M${f(g1[0])} ${f(g1[1])}v-34M${f(g2[0])} ${f(g2[1])}v-34`,'#1c5a48',7)+ln(`M${f(g1[0])} ${f(g1[1]-34)}L${f(g2[0])} ${f(g2[1]-34)}`,'#0f9d58',10);return s}
/* xe nhìn từ trên, quay theo hướng chạy */
function topTruck(u,v,a,k=1){const c=cos(a),n=sin(a),bx=(x0,x1,w,z0,z1,cs)=>{const q=(x,y,z)=>Q(u+(c*x-n*y)*k,v+(n*x+c*y)*k,z*k),V=[[x0,-w],[x1,-w],[x1,w],[x0,w]];let s='';for(let i=0;i<4;i++){const A=V[i],B=V[(i+1)%4],F=[q(A[0],A[1],z0),q(B[0],B[1],z0),q(B[0],B[1],z1),q(A[0],A[1],z1)];let ar=0;F.forEach((m,j)=>{const o=F[(j+1)%4];ar+=m[0]*o[1]-o[0]*m[1]});if(ar>0)s+=pg(F,i%2?cs[2]:cs[1])}return s+pg(V.map(m=>q(m[0],m[1],z1)),cs[0])};
 const w=[[-25,11],[-15,11],[18,11],[-25,-11],[-15,-11],[18,-11]].map(q=>{const o=Q(u+(c*q[0]-n*q[1])*k,v+(n*q[0]+c*q[1])*k,3*k);return el(o[0],o[1],5*k,4.5*k,'#1a1d1d')}).join(''),cab=bx(10,26,10,5,24,['#fff','#e3eae8','#cfd9d6'])+bx(21,26.5,8.500,14,22,['#e9f6fa','#8cc7d8','#8cc7d8']),gr=['#1d6b52','#2a8a69','#1d6b52'],wd=['#c59a63','#d3a86e','#b98d56'],bed=bx(-31,8,11,5,9,gr)+[9,12.5,16].map(z=>bx(-31,8,11,z,z+2.4,wd)+bx(-31,8,10.6,z+2.4,z+3.5,gr)).join('')+bx(-29.500,6.500,9.500,19.5,19.6,['#4d3a27','#4d3a27','#4d3a27']);
 const sh=flat(u-26*k,v-6*k,60*k,26*k,'#1a120a','opacity=".28"');return sh+w+(n<-.3?cab+bed:n>.3?bed+cab:c>0?bed+cab:cab+bed)}
const RT=(()=>{const pt=[[1150,1231],[1336,1231],[1336,668],[1670,668],[1670,334],[2004,334],[2004,150],[2062,150]],r=20,o=[];for(let i=0;i<pt.length;i++){const p=pt[i],a=pt[i-1],b=pt[i+1];if(!a||!b){o.push(p);continue}const d=(x,y)=>{const l=Math.hypot(y[0]-x[0],y[1]-x[1]);return[(y[0]-x[0])/l,(y[1]-x[1])/l]},m=d(p,a),n=d(p,b);for(let k=0;k<=8;k++){const t=k/8,w=1-t;o.push([w*w*(p[0]+m[0]*r)+2*w*t*p[0]+t*t*(p[0]+n[0]*r),w*w*(p[1]+m[1]*r)+2*w*t*p[1]+t*t*(p[1]+n[1]*r)])}}const l=[0];for(let i=1;i<o.length;i++)l.push(l[i-1]+Math.hypot(o[i][0]-o[i-1][0],o[i][1]-o[i-1][1]));return{o,l,T:l[l.length-1]}})();
const onR=s=>{s=C(s,0,RT.T);let i=1;while(i<RT.l.length-1&&RT.l[i]<s)i++;const k=(s-RT.l[i-1])/(RT.l[i]-RT.l[i-1]),a=RT.o[i-1],b=RT.o[i];return[L(a[0],b[0],k),L(a[1],b[1],k)]};
const tag=(p,txt,w)=>G(`translate(${f(p[0])} ${f(p[1])})`,ln('M0 0V-34','#1c3a32',3)+rc(-w/2,-72,w,42,11,'#12382b','stroke="#fff" stroke-width="2.500"')+`<text y="-43" text-anchor="middle" font-size="23" font-weight="700" fill="#fff">${txt}</text>`);

/* ===== Các cảnh ===== */
const GL=(h,x,y,r,s,k)=>G(`translate(${f(x)} ${f(y)}) rotate(${f(r)}) scale(${k?-s:s} ${s})`,h);
const HAND=P('M-60 40Q-66 -20 -30 -34L20 -40Q52 -36 56 -6Q58 32 22 50L-30 56Z','url(#hv-glove)','stroke="#24598f" stroke-width="2"');
const FING=[[-6,-34,66,-42],[2,-14,78,-14],[2,8,74,14],[-4,28,58,38]].map(q=>cap([q[0],q[1]],[q[2],q[3]],13,11,'#5b9fdf','stroke="#2a63a0" stroke-width="1.5"')).join('');
const SL=P('M-420 -10L-52 -40Q-40 6 -48 58L-420 96Z','url(#hv-uni)')+rc(-72,-44,26,106,9,'#0e503c');

const S=[
{n:'Cạo mủ',c:'Cạo một đường xiên từ trên xuống, đặt chén vào kiềng; mủ chảy theo đường cạo, qua máng sắt rồi nhỏ từng giọt vào chén.',d:15,
 cam(p){const z=K(p,.66,.8);return[1+1.25*z,L(800,665,z),L(470,500,z)]},
 bg(){const x=536;let q=P(`M${x-106} -420Q${x-102} 700 ${x-150} 1204Q${x} 1222 ${x+150} 1204Q${x+104} 700 ${x+106} -420Z`,'url(#hv-bark)');
  q+=rng(120).map(i=>{const yy=-400+i*13.2,px=x-90+R(i)*176,rr=6+R(i+4)*22;return P(`M${f(-rr)} 0Q${f(-rr*.7)} ${f(-rr*.9)} 0 ${f(-rr*.7)}T${f(rr)} ${f(-rr*.1)}Q${f(rr*.7)} ${f(rr*.8)} 0 ${f(rr*.6)}T${f(-rr)} 0Z`,['#dfe5c4','#5d6b48','#a9b58a','#7c6752','#c9d0a4'][i%5],`opacity=".5" transform="translate(${f(px)} ${f(yy)}) rotate(${f(R(i+2)*90)})"`)}).join('')+rng(66).map(i=>ln(`M${f(x-90+R(i+80)*176)} ${-390+i*24}q6 14 -2 26`,'#4f3f30',2.2,'opacity=".45"')).join('');
  q+=P(`M${x-108} 176L${x+108} 292V474L${x-108} 358Z`,'#6b391d')+P(`M${x-108} 236L${x+108} 352V474L${x-108} 358Z`,'#955429')+rng(13).map(i=>ln(`M${x-106} ${184+i*13}Q${x} ${244+i*13+R(i)*4} ${x+106} ${298+i*13}`,'#54290f',1.5,'opacity=".55"')).join('');
  return forest(760)+groundSoil(760,'grass')+shade(760)+el(575,858,130,16,'#1f3a1c','opacity=".45"')+G('translate(266.4 192.4) scale(.55)',q)+el(1130,858,62,9,'#1f3a1c','opacity=".45"')+bucket(1130,856,1.35,.75,0,'white',5)},
 fg(p,t){const x=536,A=[x-107,356],B=[x+107,472],N=(a,b)=>[a*.55+266.4,b*.55+192.4],k=K(p,.05,.34),tip=[L(A[0],B[0],k),L(A[1],B[1],k)],ret=K(p,.35,.44),put=K(p,.46,.58),run=K(p,.68,.82),go=K(p,.632,.77),tq=C((p-.605)/.035),bk=tq>=.5,sx=1-.48*sin(tq*PI),X0=x+176,cy=636;
  let s='';
  /* vết cạo mới */
  s+=ln(`M${A[0]} ${A[1]}L${f(tip[0])} ${f(tip[1])}`,'#e7b07c',12)+ln(`M${A[0]} ${A[1]+6}L${f(tip[0])} ${f(tip[1]+6)}`,'#8b4c26',3);
  /* mủ rịn rồi chảy theo rãnh */
  if(run>0){const e=[L(A[0],B[0],run),L(A[1],B[1],run)];s+=ln(`M${A[0]+2} ${A[1]+1}L${f(e[0])} ${f(e[1]+1)}`,'#fffef8',L(3,7.5,run))+el(e[0],e[1]+2,6,5,'#fffef8')}
  /* kiềng: vòng sau + 2 chân cắm vào thân */
  const ring=(a)=>`<path d="M${X0-62} ${cy}A62 15 0 0 ${a} ${X0+62} ${cy}" fill="none" stroke="#39423f" stroke-width="5"/>`;
  s+=ring(1)+(p<.6?ring(0):'')+ln(`M${X0-62} ${cy}q-14 -12 -24 -2q-6 10 6 12q12 0 14 -10M${X0-86} ${cy+2}L${X0-92} ${cy+74}M${X0-66} ${cy+6}L${X0-74} ${cy+82}`,'#39423f',4.6)+ln(`M${X0-84} ${cy-1}l22 3`,'#6d7774',1.6);
  /* máng sắt răng cưa đóng vào thân */
  s+=P(`M${x+88} ${B[1]-8}l9 5l-3 8l10 4l-3 9l10 4l-2 8L${X0-16} ${B[1]+76}Q${X0-2} ${B[1]+82} ${X0+4} ${B[1]+70}Q${X0+6} ${B[1]+60} ${X0-4} ${B[1]+52}L${x+124} ${B[1]-8}Z`,'url(#hv-spt)','stroke="#5f6a66" stroke-width="2.4" stroke-linejoin="round"')+ln(`M${x+114} ${B[1]+12}L${X0-8} ${B[1]+64}`,'#6e7a76',3,'opacity=".6"');
  const sp=K(p,.79,.86);if(sp>0)s+=ln(`M${x+108} ${B[1]+7}L${f(L(x+108,X0-3,sp))} ${f(L(B[1]+7,B[1]+66,sp))}`,'#fffef8',7);
  /* chén */
  const inR=p>=.6,cx=X0+(1-put)*250,cu=cy-16-(1-put)*30-sin(put*PI)*44+K(p,.57,.6)*0;
  const cup=(X,Y,fl)=>el(X,Y,68,16,'#080b0b')+(fl>0?el(X,Y+L(17,7,fl),L(40,57,fl),L(6,11,fl),'#fffdf4'):'')+P(`M${X-68} ${Y}Q${X-60} ${Y+78} ${X} ${Y+82}Q${X+60} ${Y+78} ${X+68} ${Y}A68 17 0 0 1 ${X-68} ${Y}Z`,'url(#hv-blk)')+`<path d="M${X-68} ${Y}A68 17 0 0 0 ${X+68} ${Y}" fill="none" stroke="#5a6462" stroke-width="4"/>`+ln(`M${X-50} ${Y+26}Q${X-42} ${Y+58} ${X-22} ${Y+70}`,'#8a9492',5,'opacity=".4"');
  const fl=K(p,.86,1)*.5;if(put>0)s+=cup(cx,cu,p>.87?.12+fl:0);
  if(inR)s+=ring(0);
  /* từng giọt */
  if(p>.845){const u=(t*1.05)%1,y0=B[1]+76,y1=cu+10;s+=P(`M${X0-2} ${f(L(y0,y1,u*u)-10)}q9 13 0 20q-9 -7 0 -20Z`,'#fffef8')+el(X0-2,y0-2,4+u*2.500,4+u*4,'#fffef8')+(u<.25?`<ellipse cx="${X0-2}" cy="${f(y1+4)}" rx="${f(10+u*90)}" ry="${f(2+u*14)}" fill="none" stroke="#cfcab4" stroke-width="2" opacity="${f((1-u*4)*10)/10}"/>`:'')}
  /* dăm vỏ rơi */
  if(k>.02&&k<.99)s+=rng(8).map(i=>{const u=(t*.75+i/8)%1;return G(T(tip[0]-6-u*40+i*4,tip[1]+14+u*u*330,1,u*400+i*50),ln('M-9 0q9 -10 18 0q-6 5 -10 1','#dca56f',4.5),1-u)}).join('');
  
  /* người cạo mủ, toàn thân, tỷ lệ như các cảnh khác */
  const tn=N(tip[0],tip[1]),kh=[tn[0]+60,tn[1]+33+sin(t*8)*1.2*(k>0&&k<1?1:0)],ch=N(cx+58,cu+22),has=p>.44&&p<.585,hx=L(836,912,k)-30*K(p,.46,.58)+go*330,rest=[hx-26,640];
  const mix=(a,b,q)=>[L(a[0],b[0],q),L(a[1],b[1],q)],h=p<.44?mix(kh,rest,ret):p<.585?mix(rest,ch,K(p,.44,.47)):mix(ch,rest,K(p,.585,.612)),kd=mix([kh[0]+46,kh[1]+25],[hx+30,668],ret);
  const knife=ret<1?ln(`M${f(L(tn[0]+22,rest[0]-70,ret))} ${f(L(tn[1]+12,700,ret))}L${f(L(kh[0]+74,rest[0]+44,ret))} ${f(L(kh[1]+41,640,ret))}`,'#5a3a20',8)+ln(`M${f(L(tn[0]+1,rest[0]-86,ret))} ${f(L(tn[1],706,ret))}L${f(L(tn[0]+24,rest[0]-68,ret))} ${f(L(tn[1]+13,699,ret))}`,'#d9e0dd',8):ln(`M${f(kd[0]-46)} ${f(kd[1]+22)}L${f(kd[0]+30)} ${f(kd[1]-16)}`,'#5a3a20',8)+ln(`M${f(kd[0]-60)} ${f(kd[1]+29)}L${f(kd[0]-44)} ${f(kd[1]+21)}`,'#d9e0dd',8);
  const ft=go>0&&go<1?step(hx+6,862,1.95,t*5,1):[[hx-24+go*0,862],[hx+44,862]];
  const w=el(hx+8,862,96,11,'#1f3a1c','opacity=".4"')+G(`translate(${f((hx+8)*(1-sx))} 0) scale(${f(sx*100)/100} 1)`,person({s:1.95,dir:bk?1:-1,hip:[hx,599],lean:bk?3:L(L(L(17,8,ret),19,K(p,.46,.58)),4,K(p,.585,.615)),nod:2,feet:ft,hand:bk?[hx+20,650]:h,hand2:bk?[hx-24,655]:kd,mid:bk?'':knife,woman:1,skin:'#e8b98f',boot:'#24507e'}));
  return dapple(790,t,16)+G('translate(266.4 192.4) scale(.55)',s)+w+rays(t,.9)}},
{n:'Mủ đông trong chén',c:'Nắng ngả dần qua tán lá. Mủ nước trong chén nhựa đông lại thành khối đặc.',d:9,
 bg(){let s=rc(-60,-60,1720,1020,0,'url(#hv-sky)')+canopy(-20,760,60,900,.55)+el(1350,60,560,460,'url(#hv-sun)');s+=P('M430 -40Q440 500 400 940H1200Q1150 500 1170 -40Z','url(#hv-bark)')+rng(90).map(i=>el(450+R(i)*700,R(i+3)*900,14+R(i+4)*44,16+R(i+7)*26,['#e4e8c8','#5d6b48','#a9b58a','#7c6752'][i%4],'opacity=".42"')).join('')+rng(50).map(i=>ln(`M${f(450+R(i+80)*700)} ${f(R(i+90)*860)}q10 30 -4 66`,'#5a4836',4,'opacity=".4"')).join('');
  s+=P('M434 60L1166 -10V120L436 190Z','#8a4e29')+ln('M436 186L900 140','#fffef8',16);s+=P('M764 142l12 -20l12 16l12 -18l12 17l12 -17l12 18l12 -14L842 214Q808 236 776 214Z','url(#hv-spt)','stroke="#5f6a66" stroke-width="4" stroke-linejoin="round"')+ln('M808 140V212','#fffef8',14)+ln('M556 500q-34 -30 -52 -4q-10 28 18 30q26 -4 26 -26M508 512L494 720M540 524L528 738','#39423f',11);return s},
 fg(p,t){const x=806,fill=K(p,.0,.48),set=K(p,.5,.86),y0=430,ry=62,lv=L(y0+190,y0+34,fill),k=L(.62,.95,fill),rx=250*k,r2=ry*k;let s=el(x,y0,268,72,'#050707')+el(x,y0+6,250,ry,'#1a2020');
  const mix=(a,b)=>`rgb(${a.map((v,i)=>Math.round(L(v,b[i],set))).join(',')})`;s+=`<clipPath id="hv-cc"><path d="M${x-262} ${y0}Q${x-244} ${y0+330} ${x} ${y0+346}Q${x+244} ${y0+330} ${x+262} ${y0}A262 68 0 0 0 ${x-262} ${y0}Z M${x-262} ${y0}A262 68 0 0 1 ${x+262} ${y0}Z"/></clipPath><g clip-path="url(#hv-cc)">`;
  s+=el(x,lv,rx,r2,mix([255,254,248],[240,228,190]));const dm=set*26;s+=P(`M${f(x-rx*.985)} ${f(lv)}C${f(x-rx*.8)} ${f(lv-r2*.9-dm)} ${f(x+rx*.8)} ${f(lv-r2*.9-dm)} ${f(x+rx*.985)} ${f(lv)}C${f(x+rx*.7)} ${f(lv+r2*1.15)} ${f(x-rx*.7)} ${f(lv+r2*1.15)} ${f(x-rx*.985)} ${f(lv)}Z`,'url(#hv-lump)',`opacity="${f(set*10)/10}"`);
  s+=el(x-70,lv-14,80*(1-set*.5),10,'#fff',`opacity="${f((.9-set*.75)*100)/100}"`);
  s+=rng(12).map(i=>ln(`M${f(x-190+R(i)*330)} ${f(lv-22+R(i+5)*46)}q${f(18+R(i)*20)} ${f(R(i+2)*14-7)} ${f(44+R(i)*24)} 2`,'#b7a672',3,`opacity="${f(set*.75*100)/100}"`)).join('');
  if(p<.5)s+=[0,.5].map(o=>{const u=(t*1.1+o)%1;return`<ellipse cx="${x+6}" cy="${f(lv)}" rx="${f(12+u*120)}" ry="${f(3+u*28)}" fill="none" stroke="#dcd8c2" stroke-width="3" opacity="${f((1-u)*10)/10}"/>`}).join('');s+='</g>';
  if(p<.5){const u=(t*1.1)%1;s+=P(`M${x+2} ${f(L(222,lv-10,u*u))}q13 18 0 28q-13 -10 0 -28Z`,'#fffef8')+el(x+2,222,6+u*3,6+u*6,'#fffef8')}
  s+=P(`M${x-268} ${y0}Q${x-248} ${y0+336} ${x} ${y0+352}Q${x+248} ${y0+336} ${x+268} ${y0}A268 72 0 0 1 ${x-268} ${y0}Z`,'url(#hv-blk)')+`<path d="M${x-268} ${y0}A268 72 0 0 0 ${x+268} ${y0}" fill="none" stroke="#515b59" stroke-width="9"/><path d="M${x-268} ${y0}A268 72 0 0 1 ${x+268} ${y0}" fill="none" stroke="#2c3533" stroke-width="7"/>`+P(`M${x-200} ${y0+90}Q${x-176} ${y0+250} ${x-110} ${y0+300}`,'none','stroke="#7b8684" stroke-width="12" stroke-linecap="round" opacity=".5"');
  s+=ln(`M${x-256} ${y0+72}Q${x} ${y0+176} ${x+256} ${y0+72}`,'#39423f',12)+ln(`M${x-250} ${y0+70}Q${x} ${y0+170} ${x+250} ${y0+70}`,'#7d8885',3);const sw=L(-900,1500,K(p,.36,.98));s+=`<g opacity=".3">`+rng(7).map(i=>el(sw+R(i)*620,120+i*120,210,64,'#16301c',`transform="rotate(-24 ${f(sw+R(i)*620)} ${120+i*120})"`)).join('')+`</g>`;return s+rays(t+p*7,1.1)}},
{n:'Bóc chén vào xô nhựa',c:'Úp từng chén, dùng móc kéo khối mủ ra và thả vào xô nhựa.',d:10,
 bg(){let s=rc(-60,-60,1720,1020,0,'#7d5a3c')+rng(230).map(i=>{const x=R(i)*1640-20,y=R(i+400)*940-20;return P(`M-38 0Q0 -20 38 0Q0 20 -38 0Z`,['#a67c50','#8c6239','#c79c68','#6b4a2c','#b48a58','#7d9150'][i%6],`stroke="#5a3d22" stroke-width="1.5" transform="translate(${f(x)} ${f(y)}) rotate(${f(R(i+7)*360)}) scale(${f(10*(.7+R(i+9)*.8))/10})"`)}).join('');return s+rc(-60,-60,1720,1020,0,'#2c1c0c','opacity=".16"')},
 fg(p,t){const bx=1010,by=560,n=3,u=C(p*1.02)*n,i=Math.min(n-1,Math.floor(u)),q=u-i;const rest=[[-120,30],[40,64],[150,8],[-30,-34],[90,-70],[-150,-48],[-190,20]],put=[[-60,20],[96,34],[14,-34]];
  let s=el(bx+40,by+290,360,70,'#1d1208','opacity=".45"')+P(`M${bx-330} ${by}L${bx-262} ${by+300}Q${bx} ${by+380} ${bx+262} ${by+300}L${bx+330} ${by}Z`,'url(#hv-white)','stroke="#8a9793" stroke-width="3"')+ln(`M${bx-322} ${by+38}Q${bx} ${by+196} ${bx+322} ${by+38}`,'#d8434a',9)+el(bx,by,334,142,'#eef4f1','stroke="#9aa7a3" stroke-width="4"')+el(bx,by+8,306,122,'#6f7a70');
  s+=`<clipPath id="hv-bk"><path d="M${bx-306} -60H${bx+306}V${by+8}A306 122 0 0 1 ${bx-306} ${by+8}Z"/></clipPath><g clip-path="url(#hv-bk)">`+rest.map((r,j)=>lump(bx+r[0],by+r[1]+16,92,j,R(j)*24-12)).join('')+put.slice(0,i).map((r,j)=>lump(bx+r[0],by+r[1]-12,106,j+1,j*14-10)).join('');
  const fall=C((q-.56)/.2),land=put[i],cx=L(-300,640,K(q,0,.2))-L(0,900,K(q,.82,1)),cy=L(160,330,K(q,0,.2))-L(0,200,K(q,.82,1)),rot=L(0,64,K(q,.18,.42)),pull=K(q,.36,.56),ra=(rot-90)*PI/180;
  const out=[cx+cos(ra+PI/2)*0+pull*150,cy+pull*70],lx=L(out[0],bx+land[0],fall),ly=L(out[1],by+land[1]-12,fall*fall)-sin(fall*PI)*70;
  const lumpS=lump(lx,ly,106,i+1,L(150,i*14-10+360*0,fall));if(q>=.76)s+=lump(bx+land[0],by+land[1]-12,106,i+1,i*14-10);s+='</g>';
  /* chén + tay trái */
  const cup=G(T(cx,cy,1,rot),P('M-132 -14Q-122 120 0 130Q122 120 132 -14Z','url(#hv-blk)')+el(0,-14,132,38,'#0a0d0d','stroke="#515b59" stroke-width="6"')+el(134,-22,12,9,'none','stroke="#2c3533" stroke-width="6"')+(pull<.05?el(0,-16,118,31,'#ecdcae')+rng(6).map(j=>ln(`M${-80+j*26} ${-22+j%3*7}q12 5 24 0`,'#bfa566',2.5)).join(''):''));
  s+=GL(SL+HAND,cx-150,cy-10,14+rot*.3,1.25);if(pull>=.05&&q<.76)s+=lumpS;s+=cup+GL(FING,cx-118,cy-4,14+rot*.3,1.25);
  /* móc sắt + tay phải */
  const hk=K(q,.26,.38)*(1-K(q,.62,.8)),hx=L(1750,out[0]+66,hk),hy=L(60,out[1]+10,hk);s+=ln(`M${f(hx)} ${f(hy)}q-34 26 -40 -14M${f(hx)} ${f(hy)}L${f(hx+250)} ${f(hy-120)}`,'#4e4742',13)+ln(`M${f(hx+8)} ${f(hy-7)}L${f(hx+240)} ${f(hy-118)}`,'#8f8780',3)+GL(SL+HAND+FING,hx+262,hy-128,-22,1.15,1);
  s+=rng(11).map(j=>el(R(j+3)*1600+sin(t*.5+j)*14,R(j+5)*880,70+R(j)*90,26+R(j)*30,'#fff0b0',`opacity="${f((.1+.12*sin(t*.8+j*2))*100)/100}" style="mix-blend-mode:screen"`)).join('');return s+rays(t,.6)}},
{n:'Đổ xô vào sọt sắt',c:'Xô đầy được đổ vào sọt sắt, gom mủ của cả hàng cây.',d:8,
 bg(){return forest(690)+groundSoil(690)+shade(690)+basket(1290,800,1.7,1,0,5)+basket(1440,830,1.75,1,0,8)+bucket(150,820,1.6,.95,0,'blue',3)+bucket(270,850,1.6,.95,0,'white',7)},
 fg(p,t){const gx=800,gy=830,one=(q,d,c,sd)=>{const up=K(q,0,.3),tl=K(q,.3,.5)*(1-K(q,.78,.95)),bx=gx-d*L(230,L(150,150,up),up),by=L(gy-165,gy-235,up)+K(q,.85,1)*70,rot=d*tl*118,e=C(1-(q-.4)/.28),wx=gx-d*330;
   const cen=[bx,by],a=rot*PI/180,at=(u,v)=>[cen[0]+cos(a)*u-sin(a)*v,cen[1]+sin(a)*u+cos(a)*v],B=G(T(cen[0],cen[1],1,rot),bucket(0,56,1.5,q>.68?0:Math.max(.02,e)*.98,0,c,sd));
   let z=person({x:wx,y:gy+14,s:1.75,dir:d,lean:L(20,13,up)+tl*5,hand:at(-d*48,20),hand2:at(-d*8,58),inhand:B,cap:d>0?'#14624a':'#1d6fa8',boot:d>0?'#b83236':'#24507e'});
   if(q>.4&&q<.74)z+=rng(8).map(i=>{const u=((q-.4)*7+i/8)%1;return lump(gx-d*(66-u*58)+(R(i)-.5)*40,by+10+u*u*(gy-by-120),19,i,u*200+i*40)}).join('');return z};
  const a=C(p/.52),b=C((p-.46)/.52),fl=.12+.42*C((a-.42)/.3)+.46*C((b-.42)/.3);let s=dapple(700,t)+el(gx,gy+6,130,18,'#1f1408','opacity=".45"');s+=one(a,1,'white',7)+one(b,-1,'blue',3)+basket(gx,gy,1.95,fl,0,12);return s+rays(t)}},
{n:'Chở về nhà đội',c:'Mỗi xe máy chở 2 sọt hai bên yên sau, hoặc chất lên xe máy tự chế, chạy về nhà đội.',d:10,
 bg(){const row=(n,g,y,h,w,sd,c)=>rng(n*2).map(i=>tree(i%n*g+(i>=n?n*g:0)+R(i%n+sd)*18,y,h,w+R(i%n+sd+2)*w*.25,i%n+sd,0,c)).join('');
  return rc(-60,-60,1720,800,0,'url(#hv-sky)')+el(1300,20,560,440,'url(#hv-sun)')+canopy(20,220,40,300,.5)+`<g data-l="60" data-w="1600" opacity=".5">${row(25,64,628,560,14,3,0)}</g>`+canopy(-20,190,36,500,.85)+rc(-60,612,1720,60,0,'#78bf6b')+`<g data-l="150" data-w="1680">${row(12,140,654,640,28,50,1)}</g>`+rc(-60,650,1720,60,0,'url(#hv-grass)')+canopy(-80,170,30,700)+rc(-60,692,1720,270,0,'url(#hv-soil)')+rc(-60,740,1720,16,0,'#7d4a26','opacity=".28"')+rc(-60,846,1720,20,0,'#7d4a26','opacity=".3"')+`<g data-l="330" data-w="1800">`+rng(80).map(i=>{const q=i%40;return el(q*45+(i>=40?1800:0),704+R(q)*180,9+R(q)*16,2.500,['#d9a066','#8f5228'][q%2],'opacity=".6"')}).join('')+rng(24).map(i=>{const q=i%12;return P(`M${q*150+(i>=12?1800:0)} 700l-250 220h110l190 -220Z`,'#2c2414','opacity=".22"')}).join('')+`</g>`},
 fg(p,t){const a=L(-420,1980,L(p,E(p),.35)*.94+.02),b=L(-1080,1290,L(p,E(p),.35));const dust=(x,y)=>rng(7).map(i=>{const u=(t*1.1+i/7)%1;return el(x-u*170,y-6-u*34,12+u*34,8+u*20,'#d9ab7c',`opacity="${f((1-u)*.45*100)/100}"`)}).join('');
  return dapple(705,t,26)+dust(a-150,800)+bike2(a,800,1.62,t)+dust(b-420,862)+trike(b,862,1.62,t)+rays(t)}},
{n:'Cân số thô tại nhà đội',c:'Đặt từng sọt lên cân, nhập ngày, tên công nhân, số kg mủ đông chén, mủ dây trên điện thoại rồi gửi. Sọt đã cân được tập kết chờ xe.',d:15,
 bg(){return shed(680)+pile([...rowB(40,560,716,8,.95),...rowB(860,1580,716,11,.95),...rowB(1130,1590,770,6,1.15),...rowB(20,250,776,3,1.15),...rowB(1180,1580,842,4,1.4)])},
 fg(p,t){const sx=700,sy=820,m=K(p,.0,.2),dn=K(p,.2,.26),x=L(250,sx,m),wk=m>0&&m<1,y=L(sy-130+(wk?sin(t*9)*4:0),sy-64,dn)+(p<.25?0:26*(1-Math.exp(-C((p-.25)/.25)*8)*cos(C((p-.25)/.25)*24))),bk=K(p,.29,.4),tm=C((p-.25)/.25),dep=p<.25?0:26*(1-Math.exp(-tm*8)*cos(tm*24)),v=p<.25?0:62*(1-Math.exp(-tm*9)*cos(tm*26));
  const w=(d)=>{const wx=x-d*(158+bk*(d>0?70:26)),h=[x-d*92,y-150+bk*0],rel=[wx+d*40,sy-190];return person({x:wx,y:sy+(d>0?12:-6),s:1.55,dir:d,lean:L(L(16,30,dn),4,bk),feet:wk?step(wx,sy+(d>0?12:-6),1.55,t*5+(d>0?0:PI),1):undefined,hand:[L(h[0],rel[0],bk),L(h[1],rel[1],bk)],hand2:[L(h[0]+d*14,rel[0]+d*16,bk),L(h[1]+8,rel[1],bk)],cap:d>0?'#14624a':'#2f8a4c',boot:d>0?'#b83236':'#24507e'})};
  let s=dapple(700,t,14)+el(sx,sy+6,170,16,'#1f1408','opacity=".35"')+scale(sx,sy,v,1,dep)+scale(sx,sy,v,0,dep)+w(-1)+basket(x,y,1.65,1,0,15)+w(1);
  /* người nhập số cân trên điện thoại */
  const cx=1075,cy=806,ty=K(p,.4,.44);s+=person({x:cx,y:cy,s:1.55,dir:-1,lean:3,nod:12,hand:[cx-66+sin(t*7)*4*ty,cy-292+Math.abs(sin(t*7))*5*ty],hand2:[cx-84,cy-268],woman:1,skin:'#e3ad80',boot:'#26313a',inhand:G(T(cx-88,cy-296,1,-16),rc(-19,-34,38,68,6,'#121a18')+rc(-15.500,-29,31,56,3,'#dff3ea'))});
  /* màn hình điện thoại phóng to */
  {const o=K(p,.36,.44),ch=(txt,a,b)=>txt.slice(0,Math.round(txt.length*C((p-a)/(b-a)))),F=[['Ngày','16/12/2026',.44,.51],['Đội','1',.52,.555],['Công nhân','Sok Dara',.565,.64],['Mủ đông chén','62 kg',.65,.71],['Mủ dây','4 kg',.72,.77]],pr=K(p,.8,.82)*(1-K(p,.83,.85)),ok=p>.84;
  s+=G(T(1375,L(520,448,o),.8+.2*o),rc(-158,-296,316,596,34,'#0d1513')+rc(-146,-284,292,572,24,'#f4faf7')+P('M-146 -260Q-146 -284 -122 -284H122Q146 -284 146 -260V-206H-146Z','#0f766e')+el(-108,-244,20,20,'#fff')+'<use href="#hv-lg" transform="translate(-108 -244) scale(.21)"/>'+`<text x="-76" y="-235" font-size="25" font-weight="700" fill="#fff">Nhập số cân mủ</text>`
   +F.map((q,n)=>{const y=-181+n*74,on=p>=q[2]&&p<q[3]+.01;return`<text x="-124" y="${y}" font-size="17.5" fill="#4b6a5f">${q[0]}</text>`+rc(-126,y+7,252,41,9,'#fff',`stroke="${on?'#0f9d58':'#c9dcd3'}" stroke-width="${on?3.5:2}"`)+`<text x="-110" y="${y+36}" font-size="23" font-weight="600" fill="#12332a">${ch(q[1],q[2],q[3])}${on&&sin(t*9)>0?'|':''}</text>`}).join('')
   +G(`translate(0 214) scale(${f((1-pr*.06)*100)/100})`,rc(-126,-28,252,58,14,ok?'#0f9d58':'#1c3a32')+`<text y="10" text-anchor="middle" font-size="26" font-weight="700" fill="#fff">${ok?'✓ Đã gửi':'Gửi'}</text>`)+(pr>0?el(30,220,26,26,'#fff',`opacity="${f(pr*.5*10)/10}"`):''),o)}
  return s+rays(t,.7,170)}},
{n:'Điều xe từ nhà máy',c:'Nguyên liệu đã tập kết. Nhà máy gửi lệnh, xe 15B xuất phát, chạy theo đường lô vuông góc giữa các khối cao su để đến điểm E1.',d:16,
 bg(){const W=334,w=17;let g=rc(-1400,-1400,5200,3400,0,'#b98556');for(let r=-3;r<6;r++)for(let c=-3;c<11;c++){const u=c*W+w,v=r*W+24,z=W-2*w,y=W-46;if((c==2||c==3)&&(r==2||r==3))continue;if(c==6&&r==0){g+=flat(u,v,z,y,'#c08c5c')+lot(u+206,v,z-206,y,1)+lot(u,v+206,196,y-206,2);continue}g+=lot(u,v,z,y,c*2+r+12)}
  /* vệt bánh trên đường lô */
  let rd='';for(let r=-3;r<7;r++)for(const o of[-5,5]){const a=Q(-1500,r*W+o),b=Q(3700,r*W+o);rd+=`M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}`}
  const roads=rng(10).map(k=>{const r=k-3;return flat(-1500,r*W-15,5400,30,'#cf9b69')}).join('')+rng(15).map(c=>c-3).map(c=>flat(c*W-13,-1100,26,3200,'#cf9b69')).join('')+ln(rd,'#9c6a3e',2.500,'opacity=".6"');
  g=g.replace('fill="#b98556" />','fill="#b98556" />'+roads);
  const sh=hall(2084,86,110,60,30,16,RB,{open:1}),bs=rng(9).map(k=>{const p=Q(2070+(k%5)*25,168+Math.floor(k/5)*22);return`<use href="#hv-bk${k%4}" transform="${T(p[0],p[1],.13)}"/>`}).join('');
  return `<g id="hv-aer">${g+plant()+sh+bs+tag(Q(1002,760,30),'Nhà máy chế biến',224)+tag(Q(2140,116,46),'Nhà đội 1 · Điểm E1',256)}</g>`},
 fg(p,t){const o=K(p,.01,.06),pr=K(p,.3,.32)*(1-K(p,.33,.35)),ok=p>.34,LT=['E1','D1','D2','F1','C1'],out=K(p,.38,.45);
  const F=[['PHƯƠNG TIỆN','Xe 15B',0,0,257],['TÀI XẾ','BomBa',267,0,257],['ĐỘI','Đội 1',0,1,150],['ĐIỂM GIAO NHẬN','Điểm E1',160,1,194],['PHIÊN BÓC','Phiên A',364,1,160]];
  const g=C((p-.4)/.6),dist=.86*RT.T*(g<.08?g*g/.16:g>.92?1-.04-(1-g)*(1-g)/.16+.04-0:g-.04+(g-.08)*.0476),sd=C(dist/RT.T),P0=onR(sd*RT.T),a1=onR(sd*RT.T-13),b1=onR(sd*RT.T+13),an=Math.atan2(b1[1]-a1[1],b1[0]-a1[0]);
  const s0=Q(...P0),fw=K(p,.4,.5),cxx=L(L(215,420,out),760-s0[0],fw),cyy=L(-262,500-s0[1],fw),mv=`translate(${f(cxx)} ${f(cyy)})`;const ae=document.getElementById('hv-aer');if(ae)ae.setAttribute('transform',mv);
  const tr=rng(60).map(k=>onR(sd*RT.T*k/59)).map(q=>Q(q[0],q[1])),dust=g>0&&g<1?rng(6).map(k=>{const u=(t*1.4+k/6)%1,q=onR(sd*RT.T-26-u*46),z=Q(q[0],q[1],4+u*10);return el(z[0],z[1],6+u*15,4+u*9,'#e6c39a',`opacity="${f((1-u)*.6*100)/100}"`)}).join(''):'';
  let s=G(mv,(g>0?ln('M'+tr.map(q=>f(q[0])+' '+f(q[1])).join('L'),'#fff6c8',5,'opacity=".65"'):'')+dust+topTruck(P0[0],P0[1],an,1.95)+(g>0?G(`translate(${f(s0[0])} ${f(s0[1]-86)})`,rc(-32,-20,64,34,9,'#fff','stroke="#0f766e" stroke-width="2.500"')+'<text y="5" text-anchor="middle" font-size="21" font-weight="700" fill="#12332a">15B</text>'):''));
  /* bóng mây lướt trên rừng */
  s+=[0,1].map(k=>el((t*26+k*900)%2200-300,230+k*380,250,70,'#0d2a16','opacity=".13"')).join('');
  if(out<1){let l=rc(-290,-330,580,660,24,'#fff','stroke="#0f766e" stroke-width="4"')+P('M-290 -306Q-290 -330 -266 -330H266Q290 -330 290 -306V-248H-290Z','#1c3a32')+el(-246,-289,26,26,'#fff')+'<use href="#hv-lg" transform="translate(-246 -289) scale(.27)"/>'+`<text x="-204" y="-279" font-size="30" font-weight="700" fill="#fff">ĐIỀU XE · NMCB</text>`
   +F.map((q,i)=>{const a=K(p,.06+i*.028,.1+i*.028),X=-262+q[2],Y=-222+q[3]*114;return G(`translate(${X} ${Y})`,rc(0,0,q[4],98,14,'#f4f9f6','stroke="#d2e2da" stroke-width="2"')+`<text x="16" y="34" font-size="17" font-weight="600" fill="#5b7a6e">${q[0]}</text>`+`<text x="16" y="74" font-size="30" font-weight="700" fill="#12332a" opacity="${f(a*10)/10}">${q[1]}</text>`)}).join('')
   +rc(-262,8,524,118,14,'#f4f9f6','stroke="#d2e2da" stroke-width="2"')+`<text x="-242" y="42" font-size="18" font-weight="600" fill="#5b7a6e">LÔ THU HOẠCH</text>`+LT.map((q,i)=>G(`translate(${-242+i*98} 60)`,rc(0,0,86,48,9,'#2f5d52')+`<text x="43" y="33" text-anchor="middle" font-size="25" font-weight="700" fill="#fff">${q}</text>`,K(p,.2+i*.016,.225+i*.016))).join('')
   +G(`translate(0 228) scale(${f((1-pr*.05)*100)/100})`,rc(-262,-46,524,92,18,ok?'#0f9d58':'#0f766e')+`<text y="12" text-anchor="middle" font-size="32" font-weight="700" fill="#fff">${ok?'✓ Đã gửi lệnh cho xe 15B':'Gửi lệnh điều xe'}</text>`);
  s+=G(`translate(${f(L(310,350,o)-out*760)} 450)`,rc(-284,-322,580,660,24,'#0b2a1c','opacity=".25"')+l,o)}
  return s}},
{n:'Xe 15B vào điểm E1',c:'Camera đứng yên giữa hai hàng cao su, xe 15B chạy tới gần và lớn dần.',d:8,
 bg(){const hy=430,F=900,H=1.75,X=800;let s=rc(-60,-60,1720,520,0,'url(#hv-sky)')+el(800,250,520,380,'url(#hv-sun)')+canopy(240,170,26,77,.55)+rc(-60,hy,1720,530,0,'url(#hv-grass)');const pr=(x,d)=>[X+x*F/d,hy+H*F/d];const q=(a,b,c,e='')=>P(`M${pr(a,1.4).map(f)}L${pr(b,1.4).map(f)}L${pr(b,160).map(f)}L${pr(a,160).map(f)}Z`,c,e);
  s+=q(-3.3,3.3,'url(#hv-soil)')+q(-1.75,-1.1,'#7d4a26','opacity=".28"')+q(1.1,1.75,'#7d4a26','opacity=".28"');s+=rng(60).map(i=>{const d=2+R(i)*R(i+1)*60,o=pr((R(i+2)-.5)*6,d);return el(o[0],o[1],60/d,14/d,'#e0ad78','opacity=".6"')}).join('');
  /* bóng tán ngang đường */
  s+=rng(16).map(i=>{const d=3+i*3.4,a=pr(-7,d),b=pr(7,d*1.02),c=pr(7,d*1.02+1.3),e=pr(-7,d+1.5);return P(`M${a.map(f)}L${b.map(f)}L${c.map(f)}L${e.map(f)}Z`,'#241c0e','opacity=".25"')}).join('');return s},
 fg(p,t){const hy=430,F=900,H=1.75,X=800;const d0=62,d1=3.3,u=p<.94?p/.94:1,d=L(d0,d1,1-Math.pow(1-u,1.12));if(!this.tr){const a=[];for(let i=15;i>=0;i--){const z=3.4+i*3.6;let s='';for(const sd of[-1,1])for(const col of[2,1,0]){const x=X+sd*(4.6+col*4.6)*F/z;if(x<-500||x>2100)continue;const w=.42*F/z,y=hy+H*F/z;s+=el(x-sd*w*.2,y,w*1.1,w*.16,'#1f1408','opacity=".35"')+tree(x,y,Math.min(13*F/z,1500),w,i*3+col+(sd>0?40:0),1)}a.push([z,`<g opacity="${f(C(1.35-z/70)*100)/100}">${s}</g>`])}this.tr=a}
  let s='',done=0;const sc=F/d/100*1.02,y=hy+H*F/d,sh=sin(t*13)*1.6*sc,T1=()=>rng(8).map(i=>{const k=(t*.8+i/8)%1;return el(X+(i%2?1:-1)*(120+k*130)*sc,y-20*sc-k*50*sc,(26+k*60)*sc,(18+k*38)*sc,'#d9ab7c',`opacity="${f((1-k)*.4*100)/100}"`)}).join('')+G(T(X,y+sh,sc),front());
  for(const[z,g]of this.tr){if(!done&&z<d){s+=T1();done=1}s+=g}if(!done)s+=T1();
  s+=rng(18).map(i=>{const z=3+i*2.6,o=.25+.3*(.5+.5*sin(t*.9+i*2)),x=X+(R(i+4)-.5)*7*F/z;return z<d||1?el(x,hy+H*F/z,.7*F/z,.11*F/z,'#fff3b0',`opacity="${f((z<d?o:o*.6)*100)/100}"`):''}).join('');
  /* vòm tán khép phía trên (gần camera, che trời) */
  s+=`<g opacity=".96">`+rng(26).map(i=>{const x=i*66-20,e=Math.abs(x-800)/800;return blob(x+sin(t*.6+i)*4,-46+e*88+R(i)*36,72+e*36,i+7)}).join('')+`</g>`;return s+rays(t,.9)}},
{n:'Chất từng sọt lên xe',c:'Công nhân nâng từng sọt lên bục, chuyển lên thùng xe 15B, đổ đầy rồi trùm bạt kín tránh bụi.',d:19,
 bg(){return shed(700)+pile([...rowB(1130,1590,718,7,.72),...rowB(1160,1590,756,6,.8),...rowB(1130,1590,800,6,.88),...rowB(1080,1590,850,6,.98)])},
 fg(pp,t){const p=Math.min(1,pp*19/14.4),tz=pp*19-14.2,mt=K(tz,0,.7),tp=K(tz,.7,3.7),dw=K(tz,3.8,4.5),gy=770,KS=1.42,ar=E(C(p/.2)),tx=L(-1200,20,1-Math.pow(1-C(p/.2),2.4)),wh=(tx-20)/82*57.3,u=C((p-.22)/.75)*3,i=Math.min(2,Math.floor(u)),go=p>=.22,q=go?Math.min(1,u-i):0,load=go?C((i+K(q,.68,.86))/3):0,ps=.94,sc=.92;
  const bx=300,fy=gy+66,bench=fy-196,rail=gy-268*KS,src=[[640,fy+2],[760,fy-4],[880,fy+5]],g0=src[i],b0=[bx+44,bench],r0=[bx+58,rail-14],k1=K(q,.04,.34),k2=K(q,.38,.58),k3=K(q,.62,.74)*(1-K(q,.86,.94));
  const B=[L(L(g0[0],b0[0],k1),r0[0],k2)+k3*14,L(L(g0[1],b0[1],k1),r0[1],k2)-sin(k1*PI)*30-k3*34],rot=k3*116,full=q<.7?1:q<.84?1-(q-.7)/.14:0,an=rot*PI/180,grip=(a,b)=>[B[0]+cos(an)*a-sin(an)*b,B[1]+sin(an)*a+cos(an)*b];
  const top=[tx+440,gy-190*KS+8-load*26],ha=K(q,.46,.6)*(1-K(q,.88,.95)),gA=grip(38,-66),gB=grip(33,-20),mx=tz>0?L(L(top[0],tx+455*KS,mt),tx-40*KS,tp):top[0],mb2=(mt>0&&mt<1)||(tp>0&&tp<1),man=tz>0?person({x:mx,y:top[1]+dw*300,s:ps,dir:mt<1?1:1,lean:tp>0&&tp<1?-12:2,feet:mb2?step(mx,top[1],ps,t*6,mt<1?1:-1):undefined,hand:tp>0&&tp<1?[mx+44,top[1]-66]:undefined,hand2:tp>0&&tp<1?[mx+46,top[1]-50]:undefined,cap:'#c9433f',top:'#d24a4d',pants:'#4a4f55'}):person({x:top[0],y:top[1],s:ps,dir:-1,lean:L(4,30,ha)-k3*10,hip:[L(top[0],top[0]-26,ha),top[1]-135*ps],feet:[[top[0]-18,top[1]],[top[0]+22,top[1]]],hand:[L(top[0]-26,gA[0],ha),L(top[1]-108,gA[1],ha)],hand2:[L(top[0]-32,gB[0],ha),L(top[1]-102,gB[1],ha)],cap:'#c9433f',top:'#d24a4d',pants:'#4a4f55'});
  const pour=k3>.5&&q<.85?rng(9).map(j=>{const e=((q-.7)*8+j/9)%1;return lump(B[0]+58+e*18+(R(j)-.5)*34,B[1]+20+e*e*62,11,j,e*160)}).join(''):'';
  let s=dapple(712,t,12)+G(T(tx,gy,KS),truck(0,0,load,wh,G(`scale(${1/KS}) translate(${f(-tx)} ${-gy})`,man+pour),tp));
  if(ar<.96)s+=rng(8).map(j=>{const e=(t*.9+j/8)%1;return el(tx-20-e*170,gy-14-e*44,18+e*50,12+e*26,'#cdbba8',`opacity="${f((1-e)*.5*(1-ar)*100)/100}"`)}).join('');
  s+=el(bx+4,fy+3,150,10,'#1f1408','opacity=".35"')+rc(bx-108,bench,216,10,3,'#97a5a1','stroke="#5e6b67" stroke-width="2"')+ln(`M${bx-98} ${bench+9}V${fy}M${bx+98} ${bench+9}V${fy}M${bx-98} ${bench+110}H${bx+98}M${bx-98} ${bench+56}H${bx+98}`,'#6d7a76',6);
  const hb=K(q,.26,.38)*(1-K(q,.62,.72)),wA=person({x:bx-52,y:bench,s:ps,dir:1,lean:L(4,L(34,8,k2),hb),hand:[L(bx-30,B[0]-40,hb),L(bench-108,B[1]-50,hb)],hand2:[L(bx-24,B[0]-32,hb),L(bench-102,B[1]-14,hb)],cap:'#2f8a4c',boot:'#24507e'});
  s+=src.map((w,j)=>!go||j>i?basket(w[0],w[1],sc,1,0,60+j):'').join('');
  const em=[[140,fy+12],[64,fy+4],[102,fy-42]];s+=em.map((w,j)=>go&&(j<i||(j==i&&q>=.985))?basket(w[0],w[1],sc,0,0,70+j):'').join('');
  if(go&&q<.985){const e=K(q,.9,.985);s+=wA+basket(L(B[0],em[i][0],e),L(B[1],em[i][1],e)-sin(e*PI)*70,sc,full,rot,60+i)}else s+=wA;
  const hold=go?K(q,0,.05)*(1-K(q,.34,.42)):0,nx=src[Math.min(2,i+1)][0]+104,back=K(q,.44,.9),wx=q<.44||!go?L(g0[0]+104,bx+186,k1):L(bx+186,nx,back),mb=back>.02&&back<.98,mv=(k1>0&&k1<1)||(back>0&&back<1),hh=[L(wx-34,B[0]+44,hold),L(fy-118,B[1]-62,hold)];
  s+=person({x:wx,y:fy+12,s:ps+.04,dir:mb?1:-1,lean:L(3,L(40,2,k1),hold),feet:mv?step(wx,fy+12,ps+.04,t*6,-1):undefined,hand:mb?undefined:hh,hand2:mb?undefined:[hh[0]-8,hh[1]+38*hold]});
  /* người đứng đếm sọt, cho thấy cỡ xe so với người */
  s+=person({x:1040,y:fy-26,s:ps,dir:-1,lean:2,hand:[1018,fy-150],hand2:[1012,fy-140],cap:'#1d6fa8',woman:1,skin:'#e3ad80',inhand:G(T(1010,fy-152,1,-14),rc(-10,-18,20,36,3,'#121a18')+rc(-8,-15,16,29,2,'#dff3ea'))});
  return s+rays(t,.7,170)}},
{n:'Xe 15B chở mủ về nhà máy',c:'Xe trùm bạt kín, chạy qua đường lô về nhà máy chế biến.',d:7,
 bg(){return S[4].bg()},
 fg(p,t){const x=L(-1250,1720,L(p,E(p),.3)),y=852,b=sin(t*12)*1.6,dust=rng(9).map(i=>{const u=(t*1.1+i/9)%1;return el(x+60-u*260,y-10-u*58,22+u*56,14+u*32,'#d9ab7c',`opacity="${f((1-u)*.5*100)/100}"`)}).join('');
  return dapple(705,t,26)+dust+G(T(x,y+b,1.36),truck(0,0,1,x/79*57.3,'',1))+rays(t)}}
];

/* ===== Xe container rời nhà máy: đi ngang rồi quẹo trái vào đường lô, đuôi xe quay về người xem, khuất dần =====
   Toạ độ thật (mét): X sang phải, Z ra xa, Y lên cao; mắt nhìn cao 1,75 m như cảnh xe 15B chạy tới */
const EXPORT_S=10.5;
const V3=(x,y,z)=>[800+x*900/z,430+(1.75-y)*900/z];
const hull=p=>{p=[...p].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);const c=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]),h=q=>{const r=[];for(const v of q){while(r.length>1&&c(r[r.length-2],r[r.length-1],v)<=0)r.pop();r.push(v)}r.pop();return r};return h(p).concat(h([...p].reverse()))};
/* đường đi của chốt kéo: thẳng sang phải, cung tròn sang trái, rồi thẳng ra xa; rơ-moóc bám theo sau 9 m */
const CP=(()=>{const z0=11.5,r=8.5,x0=-19,a=[],ds=.1,L1=-r-x0,L2=r*PI/2;let ax=x0-9,az=z0;for(let s=0;s<190;s+=ds){let x,z,h;if(s<L1){x=x0+s;z=z0;h=0}else if(s<L1+L2){h=(s-L1)/r;x=-r+sin(h)*r;z=z0+r-cos(h)*r}else{h=PI/2;x=0;z=z0+r+s-L1-L2}
 const d=Math.hypot(x-ax,z-az),k=(d-9)/d;ax+=(x-ax)*k;az+=(z-az)*k;a.push([x,z,h,ax,az,Math.atan2(z-az,x-ax)])}return s=>a[Math.min(a.length-1,Math.max(0,Math.round(s/ds)))]})();
function rig(s,t){const[kx,kz,kh,ax,az,ah]=CP(s),fr=(ox,oz,h)=>(l,w,y)=>V3(ox+cos(h)*l-sin(h)*w,y,oz+sin(h)*l+cos(h)*w),T=fr(ax,az,ah),K0=fr(kx,kz,kh);
 const area=q=>q.reduce((a,m,i)=>{const o=q[(i+1)%q.length];return a+m[0]*o[1]-o[0]*m[1]},0),px=900/az,sw=v=>Math.max(.3,v*px);
 /* hộp: vẽ các mặt quay về người xem; det(mặt, hàm điểm trong mặt) thêm chi tiết */
 const box=(F,l0,l1,w,y0,y1,c,det)=>{const f=[['r',[[l0,w],[l0,-w]]],['s',[[l0,-w],[l1,-w]]],['f',[[l1,-w],[l1,w]]],['d',[[l1,w],[l0,w]]]];return f.map(([n,[a,b]])=>{const q=[F(a[0],a[1],y0),F(b[0],b[1],y0),F(b[0],b[1],y1),F(a[0],a[1],y1)];if(area(q)>=0)return'';return pg(q,c[n]||c.s,`stroke="${c.e}" stroke-width="${f1(sw(.035))}" stroke-linejoin="round"`)+(det&&det[n]?det[n]((u,v)=>F(L(a[0],b[0],u),L(a[1],b[1],u),L(y0,y1,v))):'')}).join('')};
 const f1=n=>Math.round(n*100)/100,li=(a,b,c,w,o=1)=>ln(`M${a.map(f1).join(' ')}L${b.map(f1).join(' ')}`,c,f1(sw(w)),`opacity="${o}"`),qd=(P0,u0,v0,u1,v1,c,e='')=>pg([P0(u0,v0),P0(u1,v0),P0(u1,v1),P0(u0,v1)],c,e);
 const wh=(F,l,sd)=>{const c=(w,r)=>rng(18).map(i=>F(l+cos(i*PI/9)*r,w,.52+sin(i*PI/9)*r)),o=sd*1.22,seen=area(c(o,.5))*sd>0;return pg(hull([...c(o,.52),...c(sd*.62,.52)]),'#1b1e1e')+(seen?pg(c(o,.5),'#2a2e2e')+pg(c(o,.29),'#c9d2cf')+pg(c(o,.23),'#7d8885'):'')};
 const corr={s:P0=>rng(23).map(i=>li(P0((i+1)/24,.03),P0((i+1)/24,.97),'#1c3a32',.05,.45)).join('')+(cos(ah)>.25?(()=>{const a=P0(.16,.7),b=P0(.84,.7),c=P0(.16,.28),w=520,h=100;return`<g opacity="${f1(C((cos(ah)-.25)*4))}" transform="matrix(${[(b[0]-a[0])/w,(b[1]-a[1])/w,(c[0]-a[0])/h,(c[1]-a[1])/h,a[0],a[1]].map(v=>Math.round(v*1e4)/1e4).join(' ')})">`+rc(0,0,w,h,8,'#122620','opacity=".94"')+`<text x="260" y="45" text-anchor="middle" font-size="35" font-weight="800" fill="#fff">XH-KH-161226/1</text><text x="260" y="80" text-anchor="middle" font-size="23" font-weight="700" fill="#5eead4">KUMHO TIRES · CSR10 · EUDR</text></g>`})():''),
  r:P0=>qd(P0,.03,.03,.97,.97,'#356a5d')+rng(9).map(i=>li(P0(.06,.1+i*.1),P0(.94,.1+i*.1),'#234a40',.03,.6)).join('')+li(P0(.5,.02),P0(.5,.98),'#12302a',.05)+[.16,.36,.64,.84].map(u=>li(P0(u,.02),P0(u,.98),'#cfdad6',.05)+li(P0(u-.05,.4),P0(u+.05,.4),'#eef4f2',.05)).join('')+qd(P0,.56,.62,.92,.82,'#ffffff')+(()=>{if(sin(ah)<.8)return'';const a=P0(.74,.69);return`<text x="${f1(a[0])}" y="${f1(a[1])}" text-anchor="middle" font-size="${f1(sw(.17))}" font-weight="800" fill="#12332a">CSR10</text>`})()+qd(P0,.08,.64,.44,.8,'#0f766e')+(()=>{if(sin(ah)<.8)return'';const a=P0(.26,.69);return`<text x="${f1(a[0])}" y="${f1(a[1])}" text-anchor="middle" font-size="${f1(sw(.15))}" font-weight="800" fill="#fff">EUDR</text>`})()};
 const gr=[[-3.2,1.5],[-3.2,-1.5]].map(q=>T(q[0],q[1],0)).concat([[4.6,-1.5],[4.6,1.5]].map(q=>K0(q[0],q[1],0)));
 let q=pg(hull(gr),'#1f1408','opacity=".42"');
 const W=[[T,0],[T,-1.3],[K0,.1],[K0,3.3]].flatMap(([F,l])=>[1,-1].map(sd=>({F,l,sd,z:F===T?az+sin(ah)*l+cos(ah)*sd:kz+sin(kh)*l+cos(kh)*sd}))).sort((a,b)=>b.z-a.z);
 const far=W.filter(w=>w.sd>0&&cos(ah)>.12),near=W.filter(w=>!far.includes(w)),dk={s:'#334155',r:'#273244',f:'#273244',e:'#0f172a'};
 q+=far.map(w=>wh(w.F,w.l,w.sd)).join('');
 const cab=box(K0,-1.2,4.3,1.05,.62,1.05,dk)+near.filter(w=>w.F===K0).map(w=>wh(w.F,w.l,w.sd)).join('')+box(K0,1.35,3.5,1.15,3.45,3.95,{s:'#1c3a32',r:'#163029',f:'#1c3a32',e:'#0f172a'})+box(K0,1.35,4.2,1.25,1,3.45,{s:'#f4f8f6',r:'#dfe8e4',f:'#f4f8f6',e:'#64748b'},{s:P0=>qd(P0,.02,.3,.98,.42,'#0f766e')+qd(P0,.42,.56,.9,.92,'#8cc7d8','stroke="#334155"')+qd(P0,.08,.6,.3,.9,'#a9dbe8','stroke="#334155"')+li(P0(.36,.03),P0(.36,.97),'#94a3b8',.03),r:P0=>qd(P0,.12,.55,.88,.9,'#8cc7d8'),f:P0=>qd(P0,.07,.52,.93,.93,'#8cc7d8','stroke="#334155"')+qd(P0,.2,.16,.8,.42,'#334155')+qd(P0,.04,.1,.17,.24,'#fff2a8')+qd(P0,.83,.1,.96,.24,'#fff2a8')})+[1,-1].map(sd=>li(K0(3.9,sd*1.25,2.6),K0(4,sd*1.72,2.6),'#1e293b',.06)+pg([K0(4,sd*1.6,2.2),K0(4,sd*1.85,2.2),K0(4,sd*1.85,3),K0(4,sd*1.6,3)],'#1e293b')).join('');
 q+=cab+box(T,-3,9.4,1.05,.92,1.32,dk)+near.filter(w=>w.F===T).map(w=>wh(w.F,w.l,w.sd)).join('')+box(T,-3,9.6,1.25,1.32,4.1,{s:'#2f5d52',r:'#2a554a',f:'#2f5d52',e:'#14302a'},corr);
 /* cản sau, đèn, biển số */
 if(sin(ah)>.06){const R0=(w,y)=>T(-3.05,w,y),bq=(a,b,c,d,k)=>pg([R0(a,c),R0(b,c),R0(b,d),R0(a,d)],k);q+=bq(1.2,-1.2,.6,.92,'#2b3431')+bq(1.16,.78,.66,.86,'#ef4444')+bq(-.78,-1.16,.66,.86,'#ef4444')+bq(.76,.6,.66,.86,'#fbbf24')+bq(-.6,-.76,.66,.86,'#fbbf24')+bq(.34,-.34,.64,.9,'#ffffff')+(()=>{if(sin(ah)<.8)return'';const a=R0(0,.7);return`<text x="${f1(a[0])}" y="${f1(a[1])}" text-anchor="middle" font-size="${f1(sw(.16))}" font-weight="800" fill="#12332a">3F-9676</text>`})()+bq(1.12,.68,.18,.56,'#20262a')+bq(-.68,-1.12,.18,.56,'#20262a')}
 return{h:q,z:az}}
export function createExportPlayer(svg){
 const F=900,H=1.75,X0=800,hy=430,pr=(x,d)=>[X0+x*F/d,hy+H*F/d],qq=(a,b,c,d,k,e='')=>P('M'+[pr(a,c),pr(b,c),pr(b,d),pr(a,d)].map(v=>v.map(f).join(' ')).join('L')+'Z',k,e);
 svg.innerHTML=DEFS+'<g></g><g></g><g></g>';const N=[...svg.children].slice(-3);
 N[0].innerHTML=S[7].bg()+qq(-40,40,7.6,15.4,'#bd8350')+[8.9,9.7,12.8,13.6].map(z=>qq(-40,40,z,z+.45,'#8a5228','opacity=".35"')).join('')+rng(70).map(i=>{const z=7.9+R(i)*7,o=pr((R(i+5)-.5)*24,z);return el(o[0],o[1],70/z,13/z,'#e6b98a','opacity=".55"')}).join('');
 const tr=[];for(let i=17;i>=0;i--){const z=i?16+i*3.6:6.1;let s='';for(const sd of[-1,1]){if(i==1&&sd<0)continue;for(const col of i?[2,1,0]:[0]){const x=X0+sd*((i?4.6:5)+col*4.6)*F/z;if(x<-400||x>2000)continue;const w=.42*F/z,y=hy+H*F/z;s+=el(x-sd*w*.2,y,w*1.1,w*.16,'#1f1408','opacity=".35"')+tree(x,y,Math.min(13*F/z,1500),w,i*3+col+(sd>0?40:0),1)}}tr.push([z,`<g opacity="${f(C(1.4-z/85)*100)/100}">${s}</g>`])}
 /* hàng cây đứng yên trong DOM, chỉ xe đổi chỗ trước/sau từng hàng */
 N[1].innerHTML=tr.map(q=>q[1]).join('')+'<g></g>';const row=[...N[1].children],car=row.pop();let slot=-1;
 return t=>{const u=Math.max(0,t-3.4),s=5.4*t+1.9*Math.pow(u,1.95),R1=rig(s,t),zz=R1.z,sm=f(C((150-zz)/45)*100)/100;let o='';
  const c=CP(s),dust=t>.2?rng(12).map(i=>{const k=(t*.9+i/12)%1,q=pr(c[3]-cos(c[5])*(3+k*3)+(i%2?1:-1)*(.8+k*.7),Math.max(5,zz-sin(c[5])*(3+k*3)));return el(q[0],q[1]-k*50*9/zz,(20+k*70)*9/zz,(14+k*42)*9/zz,'#dcb084',`opacity="${f((1-k)*.42*sm*100)/100}"`)}).join(''):'',body=()=>`<g opacity="${sm}">${R1.h}</g>`+dust;
  const at=tr.findIndex(q=>q[0]<zz);if(at!=slot){slot=at;N[1].insertBefore(car,row[at]||null)}car.innerHTML=body();
  o+=rng(18).map(i=>{const z=5+i*2.8,x=X0+(R(i+4)-.5)*7*F/z;return el(x,hy+H*F/z,.7*F/z,.11*F/z,'#fff3b0',`opacity="${f((.2+.25*(.5+.5*sin(t*.9+i*2)))*100)/100}"`)}).join('');
  o+=`<g opacity=".96">`+rng(26).map(i=>{const x=i*66-20,e=Math.abs(x-800)/800;return blob(x+sin(t*.6+i)*4,-46+e*88+R(i)*36,72+e*36,i+7)}).join('')+`</g>`+rays(t,.8);
  N[2].innerHTML=o}}


/* ===== Vẽ theo thời gian: gọi lại với bất kỳ mốc giây nào ===== */
const X=.9;
S.reduce((a,s)=>(s.a=a,a+s.d-X),0);
export function createHarvestPlayer(svg){
  svg.innerHTML=DEFS+S.map(()=>'<g style="display:none"><g><g></g><g></g></g></g>').join('');
  const N=[...svg.children].slice(-S.length).map(g=>({g,z:g.children[0],b:g.children[0].children[0],f:g.children[0].children[1],ready:0,on:0}));
  const build=i=>{const n=N[i];if(n&&!n.ready){n.ready=1;n.b.innerHTML=S[i].bg();n.ls=[...n.b.querySelectorAll('[data-l]')]}};
  build(0);
  return time=>S.forEach((s,i)=>{
    const lt=time-s.a,n=N[i];
    if(lt<0||(lt>=s.d&&i<S.length-1)){if(n.on){n.g.style.display='none';n.f.innerHTML='';n.on=0}return}
    build(i);if(!n.on){n.g.style.display='';n.on=1}
    if(lt>1.5)build(i+1);
    const p=C(lt/s.d);
    n.g.setAttribute('opacity',i?f(E(lt/X)*100)/100:1);
    n.f.innerHTML=s.fg(p,time);
    n.ls.forEach(e=>{const w=+e.dataset.w;e.setAttribute('transform',`translate(${f(-((time*e.dataset.l*1.25)%w))} 0)`)});
    const cm=s.cam?s.cam(p):null,zm=cm?cm[0]:i==7||i==4||i==6||i==9?1:1+.035*p,zx=cm?cm[1]:800,zy=cm?cm[2]:470;
    n.z.setAttribute('transform',`translate(${f(800-zx*zm)} ${f(470-zy*zm)}) scale(${Math.round(zm*1e4)/1e4})`);
  });
}
