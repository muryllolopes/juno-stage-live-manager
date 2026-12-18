package com.junostage.livemanager

import android.bluetooth.BluetoothDevice
import android.content.Context
import android.media.midi.MidiDevice
import android.media.midi.MidiDeviceInfo
import android.media.midi.MidiInputPort
import android.media.midi.MidiManager
import android.media.midi.MidiOutputPort
import android.media.midi.MidiReceiver
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

class JunoMidiBridge(
    private val context: Context,
    private val onPortsChanged: () -> Unit,
    private val onMidiMessage: (portId: String, bytes: ByteArray) -> Unit
) {
    private data class OutputHandle(
        val id: String,
        val deviceId: Int,
        val name: String,
        val manufacturer: String,
        val port: MidiInputPort
    )

    private data class InputHandle(
        val id: String,
        val deviceId: Int,
        val name: String,
        val manufacturer: String,
        val port: MidiOutputPort,
        val receiver: MidiReceiver
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val midiManager = context.getSystemService(Context.MIDI_SERVICE) as? MidiManager

    private val openDevices = ConcurrentHashMap<Int, MidiDevice>()
    private val outputs = ConcurrentHashMap<String, OutputHandle>()
    private val inputs = ConcurrentHashMap<String, InputHandle>()
    private var callbackRegistered = false

    private val deviceCallback = object : MidiManager.DeviceCallback() {
        override fun onDeviceAdded(device: MidiDeviceInfo) {
            openMidiDevice(device)
        }

        override fun onDeviceRemoved(device: MidiDeviceInfo) {
            closeDeviceById(device.id)
            notifyStateChanged()
        }
    }

    fun start() {
        val manager = midiManager ?: return
        if (!callbackRegistered) {
            @Suppress("DEPRECATION")
            manager.registerDeviceCallback(deviceCallback, mainHandler)
            callbackRegistered = true
        }
        scanConnectedDevices()
    }

    fun release() {
        val manager = midiManager
        if (manager != null && callbackRegistered) {
            try {
                manager.unregisterDeviceCallback(deviceCallback)
            } catch (_: Exception) {
            }
            callbackRegistered = false
        }
        for (devId in openDevices.keys.toList()) {
            closeDeviceById(devId)
        }
    }

    fun openBluetoothDevice(device: BluetoothDevice, onResult: (Boolean, String) -> Unit) {
        val manager = midiManager
        if (manager == null) {
            onResult(false, "API MIDI indisponível neste aparelho.")
            return
        }
        manager.openBluetoothDevice(device, { opened ->
            if (opened == null) {
                mainHandler.post { onResult(false, "Falha ao abrir dispositivo Bluetooth MIDI.") }
            } else {
                registerOpenedDevice(opened)
                mainHandler.post { onResult(true, deviceDisplayName(opened.info)) }
            }
        }, mainHandler)
    }

    @JavascriptInterface
    fun refresh() {
        mainHandler.post {
            scanConnectedDevices()
            notifyStateChanged()
        }
    }

    @JavascriptInterface
    fun getPortsJson(): String {
        val outArr = JSONArray()
        outputs.values.sortedBy { it.name }.forEach { h ->
            outArr.put(
                JSONObject()
                    .put("id", h.id)
                    .put("name", h.name)
                    .put("manufacturer", h.manufacturer)
            )
        }

        val inArr = JSONArray()
        inputs.values.sortedBy { it.name }.forEach { h ->
            inArr.put(
                JSONObject()
                    .put("id", h.id)
                    .put("name", h.name)
                    .put("manufacturer", h.manufacturer)
            )
        }

        return JSONObject()
            .put("outputs", outArr)
            .put("inputs", inArr)
            .toString()
    }

    @JavascriptInterface
    fun send(portId: String, bytesJson: String) {
        val handle = outputs[portId] ?: return
        val bytes = try {
            val arr = JSONArray(bytesJson)
            ByteArray(arr.length()) { idx -> (arr.getInt(idx) and 0xFF).toByte() }
        } catch (_: Exception) {
            return
        }
        if (bytes.isEmpty()) return

        try {
            var offset = 0
            while (offset < bytes.size) {
                val chunk = (bytes.size - offset).coerceAtMost(512)
                handle.port.send(bytes, offset, chunk)
                offset += chunk
            }
        } catch (_: Exception) {
        }
    }

    private fun scanConnectedDevices() {
        val manager = midiManager ?: return
        val list = mutableListOf<MidiDeviceInfo>()
        @Suppress("DEPRECATION")
        list.addAll(manager.devices)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            list.addAll(manager.getDevicesForTransport(MidiManager.TRANSPORT_UNIVERSAL_MIDI_PACKETS))
        }
        list.distinctBy { it.id }.forEach { openMidiDevice(it) }
    }

    private fun openMidiDevice(info: MidiDeviceInfo) {
        val manager = midiManager ?: return
        if (openDevices.containsKey(info.id)) return

        manager.openDevice(info, { device ->
            if (device != null) {
                registerOpenedDevice(device)
            }
        }, mainHandler)
    }

    private fun registerOpenedDevice(device: MidiDevice) {
        val info = device.info
        if (openDevices.containsKey(info.id)) {
            try {
                device.close()
            } catch (_: Exception) {
            }
            return
        }
        openDevices[info.id] = device

        val props = info.properties
        val manufacturer = props.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER).orEmpty()
        val devName = deviceDisplayName(info)

        info.ports.forEach { portInfo ->
            val portName = if (portInfo.name.isNullOrBlank()) {
                devName
            } else {
                "$devName · ${portInfo.name}"
            }

            if (portInfo.type == MidiDeviceInfo.PortInfo.TYPE_INPUT) {
                // TYPE_INPUT no dispositivo recebe dados do app (porta OUT no Web MIDI)
                val inputPort = device.openInputPort(portInfo.portNumber)
                if (inputPort != null) {
                    val id = "out-${info.id}-${portInfo.portNumber}"
                    outputs[id] = OutputHandle(id, info.id, portName, manufacturer, inputPort)
                }
            } else if (portInfo.type == MidiDeviceInfo.PortInfo.TYPE_OUTPUT) {
                // TYPE_OUTPUT no dispositivo envia dados para o app (porta IN no Web MIDI)
                val outputPort = device.openOutputPort(portInfo.portNumber)
                if (outputPort != null) {
                    val id = "in-${info.id}-${portInfo.portNumber}"
                    val framer = MidiMessageFramer { completeMsg ->
                        mainHandler.post { onMidiMessage(id, completeMsg) }
                    }
                    val receiver = object : MidiReceiver() {
                        override fun onSend(msg: ByteArray, offset: Int, count: Int, timestamp: Long) {
                            framer.feed(msg, offset, count)
                        }
                    }
                    outputPort.connect(receiver)
                    inputs[id] = InputHandle(id, info.id, portName, manufacturer, outputPort, receiver)
                }
            }
        }

        notifyStateChanged()
    }

    private fun closeDeviceById(deviceId: Int) {
        outputs.entries.removeIf { (_, h) ->
            if (h.deviceId == deviceId) {
                try {
                    h.port.close()
                } catch (_: Exception) {
                }
                true
            } else {
                false
            }
        }
        inputs.entries.removeIf { (_, h) ->
            if (h.deviceId == deviceId) {
                try {
                    h.port.disconnect(h.receiver)
                    h.port.close()
                } catch (_: Exception) {
                }
                true
            } else {
                false
            }
        }
        openDevices.remove(deviceId)?.let { dev ->
            try {
                dev.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun deviceDisplayName(info: MidiDeviceInfo): String {
        val props = info.properties
        val product = props.getString(MidiDeviceInfo.PROPERTY_PRODUCT)
        val name = props.getString(MidiDeviceInfo.PROPERTY_NAME)
        val manufacturer = props.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER)
        return listOfNotNull(manufacturer?.takeIf { it.isNotBlank() }, product?.takeIf { it.isNotBlank() } ?: name?.takeIf { it.isNotBlank() })
            .distinct()
            .joinToString(" ")
            .ifBlank { "Dispositivo MIDI #${info.id}" }
    }

    private fun notifyStateChanged() {
        mainHandler.post { onPortsChanged() }
    }
}
