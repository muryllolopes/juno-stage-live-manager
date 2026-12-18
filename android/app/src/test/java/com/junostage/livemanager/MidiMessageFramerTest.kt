package com.junostage.livemanager

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class MidiMessageFramerTest {

    @Test
    fun reassemblesFragmentedSysExWithRealtimeInterleaved() {
        val messages = mutableListOf<ByteArray>()
        val framer = MidiMessageFramer { messages.add(it) }

        framer.feed(byteArrayOf(0xF0.toByte(), 0x41, 0x10, 0x00))
        framer.feed(byteArrayOf(0xF8.toByte(), 0x00, 0x25, 0x12))
        framer.feed(byteArrayOf(0x01, 0x00, 0x00, 0x00, 0x01, 0x7E, 0xF7.toByte()))

        assertEquals(1, messages.size)
        assertArrayEquals(
            byteArrayOf(
                0xF0.toByte(), 0x41, 0x10, 0x00, 0x00, 0x25, 0x12,
                0x01, 0x00, 0x00, 0x00, 0x01, 0x7E, 0xF7.toByte()
            ),
            messages[0]
        )
    }

    @Test
    fun parsesBankSelectAndProgramChangeInSingleBuffer() {
        val messages = mutableListOf<ByteArray>()
        val framer = MidiMessageFramer { messages.add(it) }

        framer.feed(
            byteArrayOf(
                0xB0.toByte(), 0x00, 85,
                0xB0.toByte(), 0x20, 64,
                0xC0.toByte(), 12
            )
        )

        assertEquals(3, messages.size)
        assertArrayEquals(byteArrayOf(0xB0.toByte(), 0x00, 85), messages[0])
        assertArrayEquals(byteArrayOf(0xB0.toByte(), 0x20, 64), messages[1])
        assertArrayEquals(byteArrayOf(0xC0.toByte(), 12), messages[2])
    }

    @Test
    fun supportsRunningStatusForControlChange() {
        val messages = mutableListOf<ByteArray>()
        val framer = MidiMessageFramer { messages.add(it) }

        framer.feed(byteArrayOf(0xB2.toByte(), 7, 100, 10, 64))

        assertEquals(2, messages.size)
        assertArrayEquals(byteArrayOf(0xB2.toByte(), 7, 100), messages[0])
        assertArrayEquals(byteArrayOf(0xB2.toByte(), 10, 64), messages[1])
    }

    @Test
    fun dropsAbortedSysExWhenNewStatusArrives() {
        val messages = mutableListOf<ByteArray>()
        val framer = MidiMessageFramer { messages.add(it) }

        framer.feed(byteArrayOf(0xF0.toByte(), 0x41, 0x10, 0xB0.toByte(), 64, 127))

        assertEquals(1, messages.size)
        assertArrayEquals(byteArrayOf(0xB0.toByte(), 64, 127), messages[0])
    }
}
