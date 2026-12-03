// Divide and concur: a row copy and a column copy of the grid, each sweep snapping every line to the
// nearest valid arrangement (max-DP over placements, cell weight 2x-1) and pulling both to the mean.
import f from"fs"
const Y=Float64Array,E=process.env,I=E.MAKEFUN_INPUT_DIR||"/input",O=E.MAKEFUN_OUTPUT_DIR||"/output",S=new Y(80),G=new Y(3200)
let z=1,T=0
const r=()=>(z=(z*1664525+1013904223)>>>0)/2**32
for(const D of f.readdirSync(I).sort()){
const A=f.readFileSync(I+"/"+D+"/puzzle.txt","utf8").trim().split("\n").map(t=>t.split(" ").map(Number).filter(x=>x)),[w,h]=A[0],n=w*h,m=h+w,u=new Y(n),v=new Y(n),a=new Y(n),b=new Y(n)
let g=0,Q=0,P=T
z=1
while(!g&&T-P<4e3&&T++<125e2){
if(Q--<1){Q=3e3;for(let i=0;i<n;i++){u[i]=r();v[i]=r()}}
const B=.7+.15*r()
for(let l=0;l<m;l++){
const p=l<h,x=p?v:u,y=p?a:b,F=p?l*w:l-h,t=p?1:w,L=p?w:h,c=A[l+1],k=c.length,e=L+2
S[0]=0
for(let i=0;i<L;i++){S[i+1]=S[i]+2*x[F+i*t]-1;y[F+i*t]=0}
G.fill(0,0,e)
for(let j=1;j<=k;j++){const q=c[j-1],o=j*e
G[o]=-1/0
for(let i=0;i<=L;i++){let V=G[o+i]
const s=i-q
if(s>=0){const U=G[o-e+s]+S[i]-S[s];if(U>V)V=U}
G[o+i+1]=V}}
let i=L,j=k
while(j>0&&i>0){const q=c[j-1],o=j*e
if(G[o+i+1]==G[o+i]){i--;continue}
for(let s=i-q;s<i;s++)y[F+s*t]=1
i-=q+1;j--}}
g=1
for(let i=0;i<n;i++){if(a[i]!=b[i])g=0
const Z=(u[i]+v[i])/2
u[i]+=B*(a[i]-Z);v[i]+=B*(b[i]-Z)}}
let s="",p=O+"/"+D
for(let i=0;i<n;)s+=(g&&a[i]?"#":".")+(++i%w?"":"\n")
f.mkdirSync(p,{recursive:!0})
f.writeFileSync(p+"/solution.txt",s)}
