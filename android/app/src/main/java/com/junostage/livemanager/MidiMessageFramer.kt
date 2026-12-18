package com.junostage.livemanager

/**
 * Reassembla pacotes recebidos de MidiReceiver.onSend em mensagens MIDI completas
 * (Channel Voice, Running Status, System Common e SysEx fragmentado), ignorando
 * mensagens System Realtime (0xF8..0xFF).
 */
class MidiMessageFramer(
    private val maxSysExBytes: Int = 65536,
    private val onMessage: (ByteArray) -> Unit
) {
    private var inSysEx = false
    private val sysExBuffer = ArrayList<Byte>(256)
    private var sysExOverflow = false

    private var runningStatus = 0
    private var currentStatus = 0
    private var expectedDataBytes = 0
    private val msgBuffer = IntArray(3)
    private var msgLength = 0

    fun feed(data: ByteArray, offset: Int = 0, count: Int = data.size - offset) {
        val end = (offset + count).coerceAtMost(data.size)
        for (i in offset.coerceAtLeast(0) until end) {
            val b = data[i].toInt() and 0xFF
            processByte(b)
        }
    }

    fun reset() {
        inSysEx = false
        sysExOverflow = false
        sysExBuffer.clear()
        runningStatus = 0
        currentStatus = 0
        expectedDataBytes = 0
        msgLength = 0
    }

    private fun processByte(b: Int) {
        if (b >= 0xF8) {
            // System Realtime: pode aparecer no meio de qualquer mensagem; não envia ao JS
            return
        }

        if (b == 0xF0) {
            inSysEx = true
            sysExOverflow = false
            sysExBuffer.clear()
            sysExBuffer.add(b.toByte())
            runningStatus = 0
            currentStatus = 0
            expectedDataBytes = 0
            msgLength = 0
            return
        }

        if (b == 0xF7) {
            if (inSysEx && !sysExOverflow) {
                sysExBuffer.add(b.toByte())
                onMessage(sysExBuffer.toByteArray())
            }
            inSysEx = false
            sysExOverflow = false
            sysExBuffer.clear()
            return
        }

        if (b >= 0x80) {
            // Qualquer status não-realtime encerra um SysEx incompleto
            if (inSysEx) {
                inSysEx = false
                sysExOverflow = false
                sysExBuffer.clear()
            }
            startStatus(b)
            return
        }

        // Data byte (0x00..0x7F)
        if (inSysEx) {
            if (!sysExOverflow) {
                if (sysExBuffer.size < maxSysExBytes - 1) {
                    sysExBuffer.add(b.toByte())
                } else {
                    sysExOverflow = true
                    sysExBuffer.clear()
                }
            }
            return
        }

        if (expectedDataBytes == 0 && runningStatus != 0) {
            startStatus(runningStatus)
        }

        if (expectedDataBytes > 0) {
            msgBuffer[msgLength++] = b
            if (msgLength == 1 + expectedDataBytes) {
                val out = ByteArray(msgLength)
                for (k in 0 until msgLength) {
                    out[k] = msgBuffer[k].toByte()
                }
                onMessage(out)
                currentStatus = 0
                expectedDataBytes = 0
                msgLength = 0
            }
        }
    }

    private fun startStatus(status: Int) {
        currentStatus = status
        msgBuffer[0] = status
        msgLength = 1

        when {
            status in 0x80..0xEF -> {
                runningStatus = status
                val kind = status and 0xF0
                expectedDataBytes = if (kind == 0xC0 || kind == 0xD0) 1 else 2
            }
            status == 0xF1 || status == 0xF3 -> {
                runningStatus = 0
                expectedDataBytes = 1
            }
            status == 0xF2 -> {
                runningStatus = 0
                expectedDataBytes = 2
            }
            status == 0xF6 -> {
                runningStatus = 0
                expectedDataBytes = 0
                msgLength = 0
                onMessage(byteArrayOf(status.toByte()))
            }
            else -> {
                runningStatus = 0
                currentStatus = 0
                expectedDataBytes = 0
                msgLength = 0
            }
        }
    }
}
