package com.radx.app

import android.Manifest.permission.*
import android.app.AlertDialog
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.getcapacitor.*
import com.getcapacitor.annotation.*
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.nearby.Nearby
import com.google.android.gms.nearby.connection.*

@CapacitorPlugin(name = "Nearby", permissions = [
    Permission(alias = "bluetooth", strings = [BLUETOOTH_SCAN, BLUETOOTH_CONNECT, BLUETOOTH_ADVERTISE]),
    Permission(alias = "coarse", strings = [ACCESS_COARSE_LOCATION]),
    Permission(alias = "location", strings = [ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION]),
    Permission(alias = "wifi", strings = [NEARBY_WIFI_DEVICES])
])
class NearbyPlugin : Plugin() {
    private val client by lazy { Nearby.getConnectionsClient(context) }
    private val main = Handler(Looper.getMainLooper())
    private var session: Session? = null
    private var permissionRequest: PluginCall? = null

    private fun aliases() = when {
        Build.VERSION.SDK_INT >= 33 -> arrayOf("bluetooth", "wifi")
        Build.VERSION.SDK_INT >= 31 -> arrayOf("bluetooth", "location")
        Build.VERSION.SDK_INT >= 29 -> arrayOf("location")
        else -> arrayOf("coarse")
    }

    @PluginMethod fun startAdvertising(call: PluginCall) = start(call)
    @PluginMethod fun startDiscovery(call: PluginCall) = start(call)

    private fun start(call: PluginCall) {
        activity.runOnUiThread {
            when {
                session != null || permissionRequest != null -> call.reject("A nearby session is already active.")
                GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) != ConnectionResult.SUCCESS ->
                    call.reject("Install or update Google Play services to connect.")
                aliases().any { getPermissionState(it) != PermissionState.GRANTED } -> {
                    permissionRequest = call
                    requestPermissionForAliases(aliases(), call, "afterPermission")
                }
                else -> begin(call)
            }
        }
    }

    @PermissionCallback private fun afterPermission(call: PluginCall) {
        activity.runOnUiThread {
            if (permissionRequest !== call) return@runOnUiThread
            permissionRequest = null
            if (aliases().any { getPermissionState(it) != PermissionState.GRANTED }) {
                call.reject("Allow the requested nearby permissions in Settings, then try again.")
            } else begin(call)
        }
    }

    private fun begin(call: PluginCall) {
        val next = Session()
        session = next
        val strategy = Strategy.P2P_POINT_TO_POINT
        try {
            val task = if (call.methodName == "startAdvertising")
                client.startAdvertising("RADX", SERVICE, next.lifecycle, AdvertisingOptions.Builder().setStrategy(strategy).build())
            else client.startDiscovery(SERVICE, next.discovery, DiscoveryOptions.Builder().setStrategy(strategy).build())
            task.addOnSuccessListener {
                if (session === next) call.resolve() else call.reject("Session ended.")
            }.addOnFailureListener {
                if (session === next) end()
                call.reject("Could not start. Check Bluetooth, Wi-Fi and nearby permissions.", it)
            }
        } catch (e: SecurityException) {
            end()
            call.reject("Nearby permission was revoked.", e)
        }
    }

    private fun emit(kind: String, message: String) {
        notifyListeners("event", JSObject().put("kind", kind).put("message", message))
    }

    private inner class Session {
        var peer: String? = null
        var connected = false
        var accepted = false
        var dialog: AlertDialog? = null
        private val timeout = Runnable { finish("Pairing timed out. Try connecting again.") }
        fun cancelTimeout() = main.removeCallbacks(timeout)
        fun finish(reason: String) {
            if (session !== this) return
            end()
            emit("ended", reason)
        }

        val payloads = object : PayloadCallback() {
            override fun onPayloadReceived(id: String, payload: Payload) {
                if (session !== this@Session || id != peer || !accepted) return
                val bytes = payload.asBytes() ?: return
                val notice = NoticeText.decode(bytes) ?: return
                emit("notice", notice)
            }
            override fun onPayloadTransferUpdate(id: String, update: PayloadTransferUpdate) {
                if (session !== this@Session || id != peer) return
                if (update.status == PayloadTransferUpdate.Status.FAILURE ||
                    update.status == PayloadTransferUpdate.Status.CANCELED)
                    emit("status", "Transfer interrupted. Send the notice again.")
            }
        }

        val lifecycle = object : ConnectionLifecycleCallback() {
            override fun onConnectionInitiated(id: String, info: ConnectionInfo) {
                if (session !== this@Session) return
                if ((peer != null && peer != id) || dialog != null || accepted) {
                    client.rejectConnection(id)
                    return
                }
                peer = id
                cancelTimeout()
                main.postDelayed(timeout, 60000)
                val digits = info.authenticationDigits
                if (digits == null || !digits.matches(Regex("[0-9]{4}"))) {
                    finish("Could not verify the pairing code.")
                    return
                }
                dialog = AlertDialog.Builder(activity)
                    .setTitle("Compare pairing codes")
                    .setMessage("Continue only if the other phone also shows " + digits + ".")
                    .setPositiveButton("Codes match") { _, _ ->
                        if (session === this@Session) {
                            accepted = true
                            client.acceptConnection(id, payloads).addOnFailureListener { finish("Pairing failed.") }
                        }
                    }
                    .setNegativeButton("Reject") { _, _ -> decline(id) }
                    .setOnCancelListener { decline(id) }
                    .show()
            }
            override fun onConnectionResult(id: String, result: ConnectionResolution) {
                if (session !== this@Session || id != peer) return
                cancelTimeout()
                if (!accepted || !result.status.isSuccess) { finish("Pairing ended. Try again."); return }
                connected = true
                client.stopDiscovery()
                client.stopAdvertising()
                emit("connected", "Connected to the verified phone")
            }
            override fun onDisconnected(id: String) {
                if (id == peer) finish("Disconnected. Start a new session to reconnect.")
            }
        }

        private fun decline(id: String) {
            if (session !== this) return
            client.rejectConnection(id)
            finish("Pairing declined.")
        }

        val discovery = object : EndpointDiscoveryCallback() {
            override fun onEndpointFound(id: String, info: DiscoveredEndpointInfo) {
                if (session !== this@Session || peer != null) return
                peer = id
                main.postDelayed(timeout, 60000)
                client.requestConnection("RADX", id, lifecycle).addOnFailureListener { finish("Connection failed. Try again.") }
            }
            override fun onEndpointLost(id: String) {}
        }
    }

    @PluginMethod fun send(call: PluginCall) {
        activity.runOnUiThread {
            val current = session
            val id = current?.peer
            val bytes = NoticeText.encode(call.getString("text").orEmpty())
            when {
                id == null || !current.connected -> call.reject("Connect to a phone first.")
                bytes == null -> call.reject("Enter a notice of up to 1,200 UTF-8 bytes.")
                else -> try {
                    client.sendPayload(id, Payload.fromBytes(bytes))
                        .addOnSuccessListener { call.resolve() }
                        .addOnFailureListener { call.reject("Could not send. Try again.", it) }
                } catch (e: SecurityException) { end(); call.reject("Nearby permission was revoked.", e) }
            }
        }
    }

    private fun end() {
        val previous = session ?: return
        session = null
        previous.cancelTimeout()
        previous.dialog?.dismiss()
        client.stopAdvertising()
        client.stopDiscovery()
        client.stopAllEndpoints()
    }

    @PluginMethod fun stop(call: PluginCall) {
        activity.runOnUiThread { end(); call.resolve() }
    }

    override fun handleOnDestroy() {
        end()
        permissionRequest = null
        super.handleOnDestroy()
    }

    companion object { private const val SERVICE = "com.radx.app.direct.v1" }
}

