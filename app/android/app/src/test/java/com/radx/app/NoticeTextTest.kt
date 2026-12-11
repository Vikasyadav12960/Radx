package com.radx.app

import org.junit.Assert.*
import org.junit.Test
import kotlin.random.Random

class NoticeTextTest {
    @Test fun validUnicodeAndByteLimit() {
        val random = Random(48)
        val tokens = listOf("é", "📢", "A", "न", "中")
        repeat(2048) {
            val body = buildString { repeat(random.nextInt(1, 601)) { append(tokens.random(random)) } }
            val bytes = body.toByteArray()
            if (bytes.size > 1200) {
                assertNull(NoticeText.encode(body))
                assertNull(NoticeText.decode(bytes))
            } else {
                assertArrayEquals(bytes, NoticeText.encode(body))
                assertEquals(body, NoticeText.decode(bytes))
            }
        }
    }
    @Test fun exactLimitAndInvalidInput() {
        assertNotNull(NoticeText.encode("é".repeat(600)))
        assertNull(NoticeText.encode("é".repeat(600) + "a"))
        assertNull(NoticeText.decode(byteArrayOf(0xc0.toByte(), 0xaf.toByte())))
        assertNull(NoticeText.encode("\uD800"))
        assertNull(NoticeText.encode("  "))
    }
}
