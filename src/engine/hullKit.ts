import * as THREE from 'three';

type Point = [number,number,number];
type Paint = number | string | THREE.Color;
export type Section = [z:number, halfWidth:number, bottom:number, top:number, offset?:number];

// All hard surfaces of a given finish share one vertex stream. Flat faces keep
// machined highlights, UVs stay at the same scale on a wing and a small hatch.
export class HullKit {
  private positions: number[] = [];
  private colors: number[] = [];
  private uv: number[] = [];
  private tint = new THREE.Color();

  face(a:Point,b:Point,c:Point,d:Point,paint:Paint,shade=1) {
    const ux=b[0]-a[0], uy=b[1]-a[1], uz=b[2]-a[2];
    const vx=c[0]-a[0], vy=c[1]-a[1], vz=c[2]-a[2];
    const x=Math.abs(uy*vz-uz*vy), y=Math.abs(uz*vx-ux*vz), z=Math.abs(ux*vy-uy*vx);
    const i=x>y && x>z ? 2 : 0, j=y>=x && y>=z ? 2 : 1;
    const col=this.tint.set(paint).multiplyScalar(shade);
    for(const p of [a,b,c,a,c,d]){
      this.positions.push(...p);
      this.colors.push(col.r,col.g,col.b);
      this.uv.push(p[i]/2.34,p[j]/2.34);
    }
  }

  // Closed chamfered sections lofted along the longitudinal axis (-Z = bow).
  spine(x:number,sections:Section[],paint:Paint,bevel=.25,side?:Paint) {
    const rings=sections.map(([z,w,b,t,o=0]):Point[]=>{
      const u=x+o,h=(t-b)*bevel,cut=Math.min(w*.54,h);
      return [[u-w+cut,b,z],[u+w-cut,b,z],[u+w,b+h,z],[u+w,t-h,z],
              [u+w-cut,t,z],[u-w+cut,t,z],[u-w,t-h,z],[u-w,b+h,z]];
    });
    for(let i=1;i<rings.length;i++){
      const a=rings[i-1],b=rings[i];
      for(let j=0;j<8;j++){
        const k=(j+1)%8;
        this.face(a[j],a[k],b[k],b[j],side && (j===2||j===6)?side:paint,[.54,.72,.83,1.08,1,1.08,.83,.72][j]);
      }
    }
    const a=rings[0],b=rings[rings.length-1];
    for(let j=0;j<3;j++){
      this.face(a[j],a[7-j],a[6-j],a[j+1],paint,.8);
      this.face(b[j],b[j+1],b[6-j],b[7-j],paint,.73);
    }
  }

  block(x:number,y:number,z:number,w:number,h:number,l:number,paint:Paint) {
    this.spine(x,[[z-l/2,w/2,y-h/2,y+h/2],[z+l/2,w/2,y-h/2,y+h/2]],paint,.16);
  }

  // Swept blade lofted between rectangular edges. The outer edge can be
  // banked above the inner one for a canted stabilizer or below for a wing.
  blade(s:number,root:Point,tip:Point,rootChord:number,tipChord:number,thick:number,
    paint:Paint,edge:Paint,fin=false) {
    const make=([x,y,z]:Point,l:number,t:number):Point[]=>{
      const w=fin?t:0, h=fin?0:t;
      return [[s*(x-w),y-h,z],[s*(x-w),y-h,z+l],[s*(x+w),y+h,z+l],[s*(x+w),y+h,z]];
    };
    const a=make(root,rootChord,thick/2), b=make(tip,tipChord,thick*.22);
    const quad=(p:Point,q:Point,r:Point,t:Point,color:Paint,k:number)=>{
      if((s>0)===(fin && tip[1]>root[1])) this.face(p,q,r,t,color,k);
      else this.face(t,r,q,p,color,k);
    };
    for(let j=0;j<4;j++){
      const k=(j+1)%4;
      quad(a[j],a[k],b[k],b[j],j%2?edge:paint,j===0?.52:1);
    }
    quad(a[3],a[2],a[1],a[0],edge,.75);
    quad(b[0],b[1],b[2],b[3],edge,.95);
  }

  // Ordered (z,r) stations can turn back into the nozzle, leaving a hollow bore.
  lathe(x:number,y:number,profile:number[][],paints:Paint[],n=24,flutes=0) {
    const ring=profile.map(([z,r])=>Array.from({length:n},(_,i):Point=>{
      const a=i*Math.PI*2/n;
      return [x+r*Math.cos(a),y+r*Math.sin(a),z];
    }));
    for(let j=1;j<ring.length;j++){
      const a=ring[j-1],b=ring[j];
      for(let i=0;i<n;i++){
        const k=(i+1)%n;
        this.face(a[i],a[k],b[k],b[i],paints[(j-1)%paints.length],1-(i%2)*flutes);
      }
    }
  }

  mesh<M extends THREE.Material>(material:M,name:string) {
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(this.positions,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(this.colors,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(this.uv,2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m=new THREE.Mesh(g,material);
    m.name=name;
    return m;
  }
}
