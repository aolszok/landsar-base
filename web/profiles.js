// Search profile rings: distance from IPP (25/50/75/95 %) of the LPI's search profile ("category" parameter of
// DiagRandomWalk) and, when a direction was given, the dispersion fan (25/50/75 %).
// The server passes no model parameters to the web UI, so the model sends the shapes as geometry at the start of the
// sample paths (closed circles = rings, closed wedges from IPP = fan) followed by a marker path - paths.js splits
// them off (splitProfileOverlay) and calls drawProfileRings().
// Toggle: Layer Settings -> "Search Profile Rings" (layerSettings.profileRings, default on).

const PROFILE_RINGS = {
	color: "#1f4e9c",            // dark blue: not used by the distribution (red/yellow) or the trail density (violet)
	ringWeight: [1.5, 2, 1.5, 1.2],
	ringDash: [null, null, "6 4", "2 6"],
	ringLabels: ["25%", "50%", "75%", "95%"],
	fanColor: "#1f4e9c",
	fanFillOpacity: [0.10, 0.07, 0.04]   // narrow (25 %) wedge strongest
};

let profileRingLayers = [];

function clearProfileRings() {
	profileRingLayers.forEach(function (l) { map.removeLayer(l); });
	profileRingLayers = [];
}

/**
 * @param shapes list of [[lat, lon], ...] closed shapes from the model
 * @param ipp [lat, lon] of the marker (IPP), null = no overlay
 */
function drawProfileRings(lpiID, shapes, ipp) {
	clearProfileRings();
	if (!ipp || !shapes || shapes.length === 0) {
		console.log("[profiles] LPI " + lpiID + ": no search profile rings in the result (category base / older model)");
		return;
	}
	let center = L.latLng(ipp[0], ipp[1]);
	let isWedge = function (ll) { return ll[0][0] === ipp[0] && ll[0][1] === ipp[1]; };
	let rings = shapes.filter(function (ll) { return !isWedge(ll); });
	let wedges = shapes.filter(isWedge);
	rings.sort(function (a, b) { return ringRadiusKm(center, a) - ringRadiusKm(center, b); });
	// ** widest wedge first (below the narrow ones)
	wedges.sort(function (a, b) { return b.length - a.length; });

	wedges.forEach(function (ll, idx) {
		let k = Math.min(PROFILE_RINGS.fanFillOpacity.length - 1, wedges.length - 1 - idx);
		let fill = PROFILE_RINGS.fanFillOpacity[k];
		let wedge = L.polygon(ll, {
			color: PROFILE_RINGS.fanColor, weight: 1, opacity: 0.6, dashArray: "4 4",
			fillColor: PROFILE_RINGS.fanColor, fillOpacity: fill, interactive: false
		});
		addProfileLayer(wedge, lpiID, {opacity: 0.6, fillOpacity: fill});
	});

	let radii = [];
	rings.forEach(function (ll, k) {
		let km = ringRadiusKm(center, ll);
		radii.push(km.toFixed(1));
		let ring = L.polyline(ll, {
			color: PROFILE_RINGS.color, weight: PROFILE_RINGS.ringWeight[k % 4],
			dashArray: PROFILE_RINGS.ringDash[k % 4], opacity: 0.85, interactive: false
		});
		addProfileLayer(ring, lpiID, {opacity: 0.85});
		let labelText = (rings.length === 4 ? PROFILE_RINGS.ringLabels[k] + " " : "") + formatKm(km);
		let north = ll.reduce(function (best, q) { return q[0] > best[0] ? q : best; }, ll[0]);
		let label = L.marker(L.latLng(north[0], north[1]), {
			interactive: false, keyboard: false,
			icon: L.divIcon({
				className: "profile-ring-label",
				html: "<span style='background:rgba(255,255,255,0.8);color:" + PROFILE_RINGS.color
					+ ";font:bold 11px sans-serif;padding:0 3px;border-radius:3px;white-space:nowrap'>" + labelText + "</span>",
				iconSize: null, iconAnchor: [20, 8]
			})
		});
		addProfileLayer(label, lpiID, null);
	});
	console.log("[profiles] LPI " + lpiID + ": " + rings.length + " rings (" + radii.join("/") + " km), "
		+ wedges.length + " fan wedges");
	updateMapBasedOnLayerSelections();
}

function ringRadiusKm(center, ll) {
	let q = ll[0];
	let dLat = (q[0] - center.lat) * 111.32;
	let dLon = (q[1] - center.lng) * 111.32 * Math.cos(center.lat * Math.PI / 180);
	return Math.sqrt(dLat * dLat + dLon * dLon);
}

function formatKm(km) {
	return (km < 1 ? km.toFixed(2) : km.toFixed(1)).replace(/\.?0+$/, "") + " km";
}

function addProfileLayer(layer, lpiID, visibleStyle) {
	layer.finderInfo = {lpiID: lpiID, finderElementType: "profileRings", visibleStyle: visibleStyle};
	map.addLayer(layer);
	profileRingLayers.push(layer);
}

/** called from layers.js updateMapBasedOnLayerSelections */
function setProfileLayerVisible(layer, visible) {
	if (layer.setStyle) {
		let st = layer.finderInfo.visibleStyle || {opacity: 0.85};
		layer.setStyle({
			color: PROFILE_RINGS.color,
			opacity: visible ? st.opacity : 0,
			fillOpacity: visible && st.fillOpacity !== undefined ? st.fillOpacity : 0
		});
	} else if (layer.setOpacity) {
		layer.setOpacity(visible ? 1 : 0);
	}
}
