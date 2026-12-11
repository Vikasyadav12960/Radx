package com.radx.app

import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException

internal object NoticeText {
    const val MAX_BYTES = 1200

    fun encode(text: String): ByteArray? {
        if (text.length > MAX_BYTES || text.isBlank()) return null
        val bytes = text.toByteArray(Charsets.UTF_8)
        return bytes.takeIf { it.size <= MAX_BYTES && decode(it) == text }
    }

    fun decode(bytes: ByteArray): String? {
        if (bytes.size !in 1..MAX_BYTES) return null
        return try {
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString().takeUnless { it.isBlank() }
        } catch (_: CharacterCodingException) { null }
    }
}
