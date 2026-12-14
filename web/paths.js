// Sample paths of the motion model.
// The model may return more paths than are drawn as lines (DiagRandomWalk: up to 300). The first PATH_LINES_SHOWN are
// drawn as white lines (as before); ALL of them feed a "trail density" layer: a soft, capped glow showing where most
// simulated walkers went over the whole simulation.

const PATH_LINES_SHOWN = 0; // was 20; 0 = only the trail density layer (lines obscured the map) - 2026-12-08
const PATH_HEAT = {
	enabled: true,
	metersPerPx: 10,    // raster resolution (was fixed 700 px wide -> ~35 m/px for a 24 km extent, blurry when zoomed in)
	maxPx: 2400,        // raster size limit per side (bigger extent -> coarser than metersPerPx)
	maxAlpha: 0.35,     // cap: even the densest place stays mostly transparent - the map is never covered (was 0.5)
	percentile: 0.99,   // densities above this percentile are clipped; higher = gradation also along busy roads / near LKP
	                    // (was 0.95, 0.98 - with 1000 paths the whole 25 % ring was clipped to full colour; 0.995 too faint)
	gamma: 1,           // extra curve on top of the scale (< 1 = faint trails stronger); 1 = off (was 0.8 linear)
	scale: "log",       // "log": each further path in the same place adds less colour; "linear": proportional
	logKnee: 2,         // log scale: t = ln(1 + v/knee) / ln(1 + cap/knee); bigger = closer to linear (roads dominate),
	                    // smaller = flatter (single trails almost as strong as roads). 2 at cap 10: 1 path 0.23, 3 paths 0.51
	blurM: 20,          // softening of the density (sigma in metres) - applied BEFORE colour/alpha
	inkNormalize: true, // longer paths than the median get less "ink" per pixel (false = off)
	inkPower: 0.5,      // weight = (median / length) ^ inkPower: 1 = same total ink per path (long paths vanish),
	                    // 0.5 = 15x longer path ~4x fainter (default), 0 = no normalization
	minDensity: 0.15,   // (was 0.3; lower because of inkNormalize) density below this (paths/px, single path centre = 1) = transparent: cuts only blurred edges
	// ** thresholds relative to the number of paths (2026-12-09): the absolute values above were tuned at ~190 paths;
	// ** with 1000 paths every single walker lit up and the whole road network covered the map.
	// ** Effective value = max(absolute, share * number of paths).
	minDensityShare: 0.001, // transparent below 0.1 % of walkers (1 path at 1000, absolute 0.15 wins below 150 paths; 0.002 too faint)
	logKneeShare: 0.005     // log knee at 0.5 % of walkers (5 paths at 1000, absolute 2 wins below 400 paths; 0.01 too faint)
};
// ** palettes (Layer Settings -> Sample Paths palette): colour stops from low to high density
const PATH_PALETTES = {
	violet: [[190, 160, 245], [80, 20, 150]],                 // default: distinct from distribution and white roads
	warm: [[255, 235, 150], [250, 150, 40], [200, 30, 20]],   // like the distribution (amplifies it, but trail != probability)
	dark: [[200, 200, 200], [40, 40, 40]]                     // neutral grey -> graphite
};
// ** the 20 drawn lines: white with a dark outline underneath, so they stand out from white roads of the base map
const PATH_OUTLINE = {enabled: true, color: "#202020", opacity: 0.7, extraWeight: 2};

function loadSamplePathsKML(lpiID) {
	return $.ajax("/webmap/servlet/?action=getSamplePathsOverlay&lpiID=" + lpiID).done(function (msg) {
		if (msg == null || msg == undefined || msg.length == 0) {
			console.log("Received empty message from getSamplePathsOverlay request");
			return;
		}

		if (msg.getElementsByTagName == undefined) {
			//  ** not XML - interpret as string
			console.log("Error on getting sample paths overlay");
			console.log(msg);
			setStatus(msg);
			return;
		}

		var track = new L.KML(msg, lpiID, "paths");

		// ** all paths -> density layer; only the first PATH_LINES_SHOWN stay as lines.
		// ** Placemarks may sit inside KML folders (nested groups) -> collect leaf polylines with their parent group.
		let allPaths = [];
		let leaves = [];
		collectPathLeaves(track, track, leaves);
		// ** search profile rings / fan come first as geometry, closed by a marker path (DiagRandomWalk) -> split off
		let split = splitProfileOverlay(leaves);
		split.overlay.forEach(function (leaf) { leaf.parent.removeLayer(leaf.layer); });
		if (split.marker) split.marker.parent.removeLayer(split.marker.layer);
		leaves = split.walkers;
		if (typeof drawProfileRings === "function") {
			try {
				drawProfileRings(lpiID, split.overlay.map(function (l) { return l.latlngs; }), split.ipp);
			} catch (err) {
				console.warn("[profiles] rings failed", err);
			}
		}
		leaves.forEach(function (leaf) { allPaths.push(leaf.latlngs); });
		for (let i = PATH_LINES_SHOWN; i < leaves.length; i++) {
			leaves[i].parent.removeLayer(leaves[i].layer);
		}
		let lineLayers = leaves;
		if (PATH_OUTLINE.enabled) {
			for (let i = 0; i < Math.min(PATH_LINES_SHOWN, leaves.length); i++) {
				let w = (leaves[i].layer.options && leaves[i].layer.options.weight) || 1;
				let outline = L.polyline(leaves[i].latlngs, {
					color: PATH_OUTLINE.color, opacity: PATH_OUTLINE.opacity,
					weight: w + PATH_OUTLINE.extraWeight, interactive: false
				});
				outline.finderInfo = {lpiID: lpiID, finderElementType: "pathsOutline"};
				map.addLayer(outline); // added before the lines -> drawn underneath
			}
		}
		console.log("[paths] " + allPaths.length + " paths received, " + Math.min(PATH_LINES_SHOWN, lineLayers.length)
			+ " drawn as lines, all used for the trail density layer");

		if (PATH_HEAT.enabled && allPaths.length > 0) {
			try {
				let heat = buildPathsHeatLayer(allPaths);
				if (heat) {
					heat.finderInfo = {lpiID: lpiID, finderElementType: "pathsHeat"};
					map.addLayer(heat);
				}
			} catch (err) {
				console.warn("[paths] trail density layer failed", err);
			}
		}

		map.addLayer(track);

		// Adjust map to show the kml (from all paths - with PATH_LINES_SHOWN = 0 the line group is empty)
		let fit = L.latLngBounds([]);
		allPaths.forEach(function (p) { p.forEach(function (q) { fit.extend(q); }); });
		if (fit.isValid()) {
			map.fitBounds(fit);
		}

		updateMapBasedOnLayerSelections();
	});
}

/**
 * Leading closed shapes followed by a marker (path of 3 identical points = IPP) are the profile overlay.
 * Anything else: no overlay, all leaves are walker paths.
 */
function splitProfileOverlay(leaves) {
	let isClosed = function (ll) {
		return ll.length >= 4 && ll[0][0] === ll[ll.length - 1][0] && ll[0][1] === ll[ll.length - 1][1];
	};
	let isMarker = function (ll) {
		return ll.length === 3 && ll.every(function (q) { return q[0] === ll[0][0] && q[1] === ll[0][1]; });
	};
	let k = 0;
	while (k < leaves.length && isClosed(leaves[k].latlngs)) k++;
	if (k < leaves.length && isMarker(leaves[k].latlngs)) {
		return {overlay: leaves.slice(0, k), marker: leaves[k], walkers: leaves.slice(k + 1), ipp: leaves[k].latlngs[0],
			removeAlso: leaves[k]};
	}
	return {overlay: [], walkers: leaves, ipp: null};
}

/** leaf polylines of a (possibly nested) group -> [{layer, parent, latlngs: [[lat, lon], ...]}] */
function collectPathLeaves(layer, parent, out) {
	if (layer instanceof L.Polyline && !(layer instanceof L.Polygon)) {
		let ll = layer.getLatLngs();
		let flat = (ll.length > 0 && Array.isArray(ll[0])) ? [].concat.apply([], ll) : ll;
		out.push({layer: layer, parent: parent, latlngs: flat.map(function (p) { return [p.lat, p.lng]; })});
	} else if (layer.eachLayer) {
		layer.eachLayer(function (sub) { collectPathLeaves(sub, layer, out); });
	}
}

/**
 * Gaussian-like blur of RGBA ImageData in place: 3 box-blur passes per axis on premultiplied colour
 * (transparent pixels do not darken edges). Own code on purpose: canvas ctx.filter="blur()" produced striped
 * garbage in the browser (GPU) - see CHANGES.md 7d.
 */
function boxBlurRGBA(imageData, sigmaPx) {
	let w = imageData.width, h = imageData.height, d = imageData.data;
	let n = w * h;
	let ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
	for (let i = 0; i < n; i++) {
		let a = d[i * 4 + 3] / 255;
		ch[0][i] = d[i * 4] * a; ch[1][i] = d[i * 4 + 1] * a; ch[2][i] = d[i * 4 + 2] * a; ch[3][i] = d[i * 4 + 3];
	}
	for (let c = 0; c < 4; c++) boxBlurFloat(ch[c], w, h, sigmaPx);
	for (let i = 0; i < n; i++) {
		let a = ch[3][i];
		let inv = a > 0.01 ? 255 / a : 0;
		d[i * 4] = ch[0][i] * inv; d[i * 4 + 1] = ch[1][i] * inv; d[i * 4 + 2] = ch[2][i] * inv; d[i * 4 + 3] = a;
	}
	return imageData;
}

/** centre value of a 1-px line after boxBlurFloat (1D kernel peak, the blur along the line keeps it) */
function blurPeak1D(sigmaPx) {
	let r = Math.max(1, Math.round(sigmaPx));
	let k = [1];
	for (let it = 0; it < 3; it++) {
		let next = new Array(k.length + 2 * r).fill(0);
		for (let i = 0; i < k.length; i++) for (let j = 0; j <= 2 * r; j++) next[i + j] += k[i] / (2 * r + 1);
		k = next;
	}
	return Math.max.apply(null, k);
}

/** 3 box-blur passes per axis (~Gaussian with sigma ~ sigmaPx) of a w*h float grid, in place; outside = 0 */
function boxBlurFloat(src, w, h, sigmaPx) {
	let r = Math.max(1, Math.round(sigmaPx));
	let tmp = new Float32Array(Math.max(w, h));
	let norm = 1 / (2 * r + 1);
	function pass(len, start, stride) {
		let acc = 0;
		for (let k = 0; k <= r && k < len; k++) acc += src[start + k * stride];
		for (let k = 0; k < len; k++) {
			tmp[k] = acc * norm;
			let add = k + r + 1, sub = k - r;
			if (add < len) acc += src[start + add * stride];
			if (sub >= 0) acc -= src[start + sub * stride];
		}
		for (let k = 0; k < len; k++) src[start + k * stride] = tmp[k];
	}
	for (let it = 0; it < 3; it++) {
		for (let y = 0; y < h; y++) pass(w, y * w, 1);
		for (let x = 0; x < w; x++) pass(h, x, w);
	}
	return src;
}

/**
 * Trail density: each path adds 1 to every raster cell it passes (once per path, so loops of one walker do not
 * count twice). Density is scaled to the PATH_HEAT.percentile and mapped to colour + alpha <= PATH_HEAT.maxAlpha.
 */
function buildPathsHeatLayer(paths) {
	let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
	paths.forEach(function (p) {
		p.forEach(function (q) {
			minLat = Math.min(minLat, q[0]); maxLat = Math.max(maxLat, q[0]);
			minLon = Math.min(minLon, q[1]); maxLon = Math.max(maxLon, q[1]);
		});
	});
	if (!(maxLat > minLat) || !(maxLon > minLon)) {
		return null;
	}
	// ** small margin so the blur is not cut at the edges
	let padLat = (maxLat - minLat) * 0.03, padLon = (maxLon - minLon) * 0.03;
	minLat -= padLat; maxLat += padLat; minLon -= padLon; maxLon += padLon;

	let kmLat = (maxLat - minLat) * 111.32;
	let kmLon = (maxLon - minLon) * 111.32 * Math.cos((minLat + maxLat) / 2 * Math.PI / 180);
	let W = Math.round(kmLon * 1000 / PATH_HEAT.metersPerPx);
	let H = Math.round(kmLat * 1000 / PATH_HEAT.metersPerPx);
	let shrink = Math.max(1, Math.max(W, H) / PATH_HEAT.maxPx);
	W = Math.max(10, Math.round(W / shrink));
	H = Math.max(10, Math.round(H / shrink));
	let mPerPx = kmLon * 1000 / W;
	let blurPx = Math.max(1, PATH_HEAT.blurM / mPerPx);
	let grid = new Float32Array(W * H);
	let stamp = new Int32Array(W * H);

	function px(q) {
		return [(q[1] - minLon) / (maxLon - minLon) * (W - 1), (maxLat - q[0]) / (maxLat - minLat) * (H - 1)];
	}

	// ** pixels of each path (once per path), then "ink": with inkNormalize every path longer than the median gets
	// ** proportionally less weight per pixel -> a few long excursions do not dominate the picture
	let pathPixels = [];
	paths.forEach(function (p, idx) {
		let id = idx + 1;
		let mine = [];
		for (let k = 1; k < p.length; k++) {
			let a = px(p[k - 1]), b = px(p[k]);
			let n = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))));
			for (let s = 0; s <= n; s++) {
				let x = Math.round(a[0] + (b[0] - a[0]) * s / n);
				let y = Math.round(a[1] + (b[1] - a[1]) * s / n);
				let i = y * W + x;
				if (x >= 0 && x < W && y >= 0 && y < H && stamp[i] !== id) {
					stamp[i] = id;
					mine.push(i);
				}
			}
		}
		pathPixels.push(mine);
	});
	let lens = pathPixels.map(function (m) { return m.length; }).filter(function (n) { return n > 0; }).sort(function (x, y) { return x - y; });
	let medianLen = lens.length ? lens[Math.floor(lens.length / 2)] : 1;
	pathPixels.forEach(function (mine) {
		let w = PATH_HEAT.inkNormalize && mine.length > medianLen ? Math.pow(medianLen / mine.length, PATH_HEAT.inkPower) : 1;
		for (let j = 0; j < mine.length; j++) grid[mine[j]] += w;
	});


	let t0 = Date.now();
	boxBlurFloat(grid, W, H, blurPx);
	// ** blur spreads a 1-px path over several px -> its centre drops to ~0.15. Rescale so that the centre of a single
	// ** path = 1 again ("paths/px" = number of paths through this place); otherwise minDensity cut every single path.
	let gain = 1 / blurPeak1D(blurPx);
	for (let i = 0; i < grid.length; i++) grid[i] *= gain;
	let blurMs = Date.now() - t0;

	let minDensity = Math.max(PATH_HEAT.minDensity, (PATH_HEAT.minDensityShare || 0) * paths.length);
	let knee = Math.max(PATH_HEAT.logKnee, (PATH_HEAT.logKneeShare || 0) * paths.length);
	let values = [];
	for (let i = 0; i < grid.length; i++) {
		if (grid[i] >= minDensity) values.push(grid[i]);
	}
	if (values.length === 0) {
		return null;
	}
	values.sort(function (x, y) { return x - y; });
	let cap = Math.max(minDensity * 2, values[Math.floor(PATH_HEAT.percentile * (values.length - 1))]);

	let heat = {grid: grid, W: W, H: H, cap: cap, minDensity: minDensity, knee: knee, palette: null};
	let palette = currentTrailPalette();
	let url = colorizePathsHeat(heat, palette);

	console.log("[paths] trail density " + W + "x" + H + " px (" + mPerPx.toFixed(1) + " m/px, blur " + blurPx.toFixed(1) + " px), " + values.length + " px (" + (100 * values.length / grid.length).toFixed(1) + "% coloured, min " + minDensity.toFixed(2) + " paths/px, knee " + knee.toFixed(1) + "), median path " + medianLen + " px" + (PATH_HEAT.inkNormalize ? " (ink ^" + PATH_HEAT.inkPower + ")" : "") + ", cap (p"
		+ Math.round(PATH_HEAT.percentile * 100) + ") = " + cap.toFixed(2) + " paths/px, scale " + PATH_HEAT.scale + ", gain " + gain.toFixed(1) + ", blur " + blurMs + " ms");
	// ** own pane below overlayPane (400: vector lines, distribution) -> never covers the 20 lines
	if (!map.getPane("pathsHeatPane")) {
		map.createPane("pathsHeatPane");
		map.getPane("pathsHeatPane").style.zIndex = 390;
		map.getPane("pathsHeatPane").style.pointerEvents = "none";
	}
	let layer = L.imageOverlay(url, [[minLat, minLon], [maxLat, maxLon]],
		{interactive: false, opacity: 1, pane: "pathsHeatPane"});
	layer.heatData = heat; // kept for re-colouring when the palette changes (layers.js)
	return layer;
}

function currentTrailPalette() {
	let p = (typeof layerSettings !== "undefined" && layerSettings.trailPalette) || "violet";
	return PATH_PALETTES[p] ? p : "violet";
}

/** density grid -> PNG data URL in the given palette (alpha capped by PATH_HEAT.maxAlpha) */
function colorizePathsHeat(heat, paletteName) {
	let stops = PATH_PALETTES[paletteName] || PATH_PALETTES.violet;
	let c1 = document.createElement("canvas");
	c1.width = heat.W; c1.height = heat.H;
	let ctx1 = c1.getContext("2d");
	let img = ctx1.createImageData(heat.W, heat.H);
	let grid = heat.grid, cap = heat.cap;
	for (let i = 0; i < grid.length; i++) {
		if (grid[i] < heat.minDensity) continue;
		let t = PATH_HEAT.scale === "log"
			? Math.log(1 + grid[i] / heat.knee) / Math.log(1 + cap / heat.knee)
			: grid[i] / cap;
		t = Math.min(1, t);
		// ** piecewise linear between the palette stops
		let x = t * (stops.length - 1);
		let k = Math.min(stops.length - 2, Math.floor(x));
		let f = x - k;
		let a = stops[k], b = stops[k + 1];
		img.data[i * 4] = a[0] + (b[0] - a[0]) * f;
		img.data[i * 4 + 1] = a[1] + (b[1] - a[1]) * f;
		img.data[i * 4 + 2] = a[2] + (b[2] - a[2]) * f;
		img.data[i * 4 + 3] = 255 * PATH_HEAT.maxAlpha * Math.pow(t, PATH_HEAT.gamma);
	}
	ctx1.putImageData(img, 0, 0);
	heat.palette = paletteName;
	return c1.toDataURL("image/png");
}

/** called from layers.js: re-colour if the palette setting changed */
function updatePathsHeatPalette(layer) {
	let p = currentTrailPalette();
	if (layer.heatData && layer.heatData.palette !== p) {
		let t0 = Date.now();
		layer.setUrl(colorizePathsHeat(layer.heatData, p));
		console.log("[paths] trail density palette -> " + p + " (" + (Date.now() - t0) + " ms)");
	}
}
