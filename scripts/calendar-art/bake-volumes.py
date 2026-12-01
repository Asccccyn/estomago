"""Bake the six span miniatures to static SVG. Requires numpy, Pillow and vtracer."""
import json
import math
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

import numpy as np
from PIL import Image, ImageDraw
import vtracer

HERE = Path(__file__).resolve().parent
DEST = HERE.parents[1] / "apps/web/src/home/grove/v1"
SCALE = 3
TOP, HEIGHT = -62, 90
# Elevation above the board, horizontal turn, width in plot units.
CAMERAS = {
    "park-train": (31, .36, 240),
    "coaster": (31, .25, 600),
    "witch-broom": (32, .23, 240),
    "pumpkin-walk": (32, .23, 600),
    "reindeer-sleigh": (31, .31, 240),
    "snow-village": (30, .36, 600),
}


def unit(vector):
    return vector / np.maximum(np.linalg.norm(vector, axis=-1, keepdims=True), 1e-9)


def trace(image, temp):
    image.save(temp / "paint.png")
    vtracer.convert_image_to_svg_py(
        str(temp/"paint.png"), str(temp/"paint.svg"), colormode="color", hierarchical="stacked",
        mode="spline", filter_speckle=3, color_precision=6, layer_difference=8,
        corner_threshold=52, length_threshold=3, max_iterations=8, splice_threshold=48, path_precision=1,
    )
    return "".join(f'<path fill="{p.attrib["fill"]}" transform="{p.get("transform","")}" d="{p.attrib["d"].strip()}"/>'
                   for p in ET.parse(temp/"paint.svg").getroot() if p.tag.endswith("path"))


def plate(name, temp):
    angle, yaw, width = CAMERAS[name]
    angle = math.radians(angle)
    rise = math.sin(angle) * math.hypot(1, yaw)
    eye = unit(np.array([-yaw, rise/math.cos(angle), 1.]))
    sun = unit(np.array([-.51, .82, .32]))
    subprocess.run(["node", str(HERE/"span-miniatures.mjs"), name, str(temp/"mesh.json")], check=True)
    model = json.loads((temp/"mesh.json").read_text())
    vertices = np.asarray([f[:3] for f in model["faces"]])
    paints = np.asarray([[int(f[3][i:i+2], 16) for i in (1,3,5)] for f in model["faces"]])
    normals = unit(np.cross(vertices[:,1]-vertices[:,0], vertices[:,2]-vertices[:,0]))
    visible = np.flatnonzero(normals @ eye > 1e-6)
    adjacent = {}
    for i in visible:
        for j in vertices[i]:
            adjacent.setdefault(tuple(j.round(5)), []).append(normals[i])
    x,y,z = vertices[:,:,0],vertices[:,:,1],vertices[:,:,2]
    points = np.stack([x+yaw*z, -y*math.cos(angle)+z*rise-TOP], axis=2)*SCALE
    depths = vertices @ eye
    pixels = np.zeros((HEIGHT*SCALE, width*SCALE, 4), dtype="uint8")
    zbuffer = np.full(pixels.shape[:2], -np.inf)
    for i in visible:
        tri = points[i]
        lo = np.maximum(0, np.floor(tri.min(axis=0)).astype(int))
        hi = np.minimum(pixels.shape[:2][::-1], np.ceil(tri.max(axis=0)).astype(int)+1)
        if np.any(hi<=lo):
            continue
        a,b,c=tri
        u,v=b-a,c-a
        det=u[0]*v[1]-u[1]*v[0]
        if abs(det)<1e-7:
            continue
        area=np.s_[lo[1]:hi[1],lo[0]:hi[0]]
        yy,xx=np.mgrid[area]
        dx,dy=xx+.5-a[0],yy+.5-a[1]
        s=(dx*v[1]-dy*v[0])/det
        t=(u[0]*dy-u[1]*dx)/det
        za,zb,zc=depths[i]
        zz=za+s*(zb-za)+t*(zc-za)
        hit=(s>=-.001)&(t>=-.001)&(s+t<=1.001)&(zz>=zbuffer[area])
        if not hit.any():
            continue
        tones=[]
        for point in vertices[i]:
            neighbors=np.asarray(adjacent[tuple(point.round(5))])
            normal=unit(neighbors[neighbors@normals[i]>.69].mean(axis=0))
            tones.append(.735+.305*max(0,float(normal@sun))+.042*float(normal[1]))
        a0,a1,a2=tones
        light=a0+s*(a1-a0)+t*(a2-a0)
        # Keep a few distinct painted values on a curved surface. Otherwise
        # tracing merges the whole continuous ramp into one flat silhouette.
        light=.80*np.round(light*13)/13+.20*light
        rgb=paints[i]*light[:,:,None]
        pixels[area][hit,:3]=np.clip(rgb[hit],0,255).round().astype("uint8")
        pixels[area][hit,3]=255
        zbuffer[area][hit]=zz[hit]
    body=trace(Image.fromarray(pixels),temp)
    # One translucent contact silhouette, reduced to vector paths at build time.
    shadow=Image.new("RGBA",(width*SCALE,HEIGHT*SCALE))
    draw=ImageDraw.Draw(shadow)
    if name=="witch-broom":
        draw.ellipse((66*SCALE,(4-TOP)*SCALE,164*SCALE,(10-TOP)*SCALE),fill="#8d7766")
    else:
        for tri in vertices:
            if tri[:,1].min()>14:
                continue
            coords=[((x+.13*y+yaw*z+1)*SCALE,(rise*z+.5-TOP)*SCALE) for x,y,z in tri]
            draw.polygon(coords,fill="#817d71")
        if name=="reindeer-sleigh":
            draw.ellipse((35*SCALE,(5-TOP)*SCALE,87*SCALE,(9-TOP)*SCALE),fill="#817d71")
    shade=trace(shadow,temp)
    paths=f'<g transform="translate(0 {TOP}) scale({1/SCALE:.8f})"><g opacity=".18">{shade}</g>{body}</g>'
    svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{HEIGHT}" viewBox="0 {TOP} {width} {HEIGHT}">{paths}{model["overlay"]}</svg>'
    out=DEST/f'span-{name}-v2.svg'
    out.write_text(svg)
    pix=Image.fromarray(pixels)
    print(name,len(svg),'bytes; visible bounds at 3x',pix.getbbox(),flush=True)


if __name__=="__main__":
    with TemporaryDirectory() as directory:
        for scene in CAMERAS:
            plate(scene,Path(directory))
