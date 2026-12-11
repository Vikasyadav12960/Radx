package com.radx.app

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // Must happen before super.onCreate(): BridgeActivity builds the bridge there.
        registerPlugin(NearbyPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
