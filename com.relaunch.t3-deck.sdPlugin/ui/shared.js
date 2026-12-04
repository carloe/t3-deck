// Property inspector glue: shows the plugin's status lines and wires the Reconnect button.
// No settings are handled here; sdpi-components saves every field through its setting="…" binding.
(() => {
	const client = window.SDPIComponents.streamDeckClient;

	const connection = document.getElementById("connection");
	const signin = document.getElementById("signin");

	client.sendToPropertyInspector.subscribe((msg) => {
		const p = msg && msg.payload;
		if (!p || p.event !== "status") return;
		connection.textContent = String(p.connection);
		connection.dataset.ok = p.connectionOk === true ? "true" : "false";
		signin.textContent = String(p.signin);
	});

	document.getElementById("reconnect").addEventListener("click", () => {
		client.send("sendToPlugin", { event: "reconnect" });
	});

	// A thread slot gets one more sentence than the other keys without settings.
	const note = document.getElementById("key-note");
	if (note) {
		client.getConnectionInfo().then((info) => {
			const action = info && info.actionInfo && info.actionInfo.action;
			if (action === "com.relaunch.t3-deck.slot") note.textContent = "Nothing to set. Its place on the deck decides which thread it shows.";
		});
	}
})();
