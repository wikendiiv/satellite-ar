// 左右の目を横に並べて描く（SBS）。グラスは左半分を左目、右半分を右目に映す。
// グラスの左右の画面は光軸が平行なので、目ごとのカメラも平行にして、視野は左右対称にする。
import * as THREE from "three";

// 仕様の視野（対角 52°）を、片目 16:10 の縦の視野に直す。
export function verticalFov(diagDeg, aspect) {
  const t = Math.tan((diagDeg / 2) * Math.PI / 180);
  return (2 * Math.atan(t / Math.hypot(aspect, 1)) * 180) / Math.PI;
}

export class StereoRig {
  constructor({ diagFovDeg = 52, eyeAspect = 1920 / 1200, ipd = 0.063, near = 0.05, far = 500 } = {}) {
    this.head = new THREE.Group();
    this.ipd = ipd;
    const fov = verticalFov(diagFovDeg, eyeAspect);
    this.left = new THREE.PerspectiveCamera(fov, eyeAspect, near, far);
    this.right = new THREE.PerspectiveCamera(fov, eyeAspect, near, far);
    this.mono = new THREE.PerspectiveCamera(fov, eyeAspect, near, far);
    this.head.add(this.left, this.right, this.mono);
    this.setIpd(ipd);
  }
  setIpd(ipd) {
    this.ipd = ipd;
    this.left.position.x = -ipd / 2;
    this.right.position.x = ipd / 2;
  }
  setFov(diagDeg) {
    for (const c of [this.left, this.right, this.mono]) { c.fov = verticalFov(diagDeg, c.aspect); c.updateProjectionMatrix(); }
  }

  render(renderer, scene, { sbs = true } = {}) {
    const size = renderer.getSize(new THREE.Vector2());
    this.head.updateMatrixWorld(true);
    renderer.setScissorTest(true);
    if (!sbs) {
      // 机の上で確かめるとき用。画面の縦横比に合わせた 1 枚。
      this.mono.aspect = size.x / size.y;
      this.mono.updateProjectionMatrix();
      renderer.setViewport(0, 0, size.x, size.y);
      renderer.setScissor(0, 0, size.x, size.y);
      renderer.render(scene, this.mono);
    } else {
      const w = size.x / 2;
      for (const [cam, x] of [[this.left, 0], [this.right, w]]) {
        // グラスでは片目 1920×1200 で 16:10。机の上の窓でも形がゆがまないよう、縦の視野はそのままで横を合わせる。
        if (cam.aspect !== w / size.y) { cam.aspect = w / size.y; cam.updateProjectionMatrix(); }
        renderer.setViewport(x, 0, w, size.y);
        renderer.setScissor(x, 0, w, size.y);
        renderer.render(scene, cam);
      }
    }
    renderer.setScissorTest(false);
  }
}
