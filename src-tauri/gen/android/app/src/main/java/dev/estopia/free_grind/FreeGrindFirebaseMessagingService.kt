package dev.estopia.free_grind

import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

class FreeGrindFirebaseMessagingService : FirebaseMessagingService() {
    override fun onCreate() {
        super.onCreate()
        MainActivity.loadPersistedNotificationPreferences(applicationContext)
        MainActivity.ensureFirebaseInitialized(applicationContext)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        Log.d("FCM", "Received message from: ${message.from}")
        Log.d("FCM", "Message id=${message.messageId}, sentTime=${message.sentTime}, dataSize=${message.data.size}")

        if (message.data.isNotEmpty()) {
            Log.d("FCM", "Message data payload: ${message.data}")
            handleDataPayload(message.data)
        }

        message.notification?.let {
            Log.d("FCM", "Message Notification Body: ${it.body}")
        }
    }

    private fun handleDataPayload(data: Map<String, String>) {
        try {
            if (isCampaignPayload(data)) {
                Log.d("FCM", "Ignoring campaign/tracking push payload")
                return
            }

            val deeplinkAction = data["action"]?.trim().orEmpty()
            val actionTarget = deeplinkAction.substringBefore('?').trimEnd('/').lowercase()
            if (actionTarget == "grindr://clear") {
                handleClearAction(deeplinkAction)
                return
            }
            if (actionTarget == "grindr://unsend" || actionTarget == "grindr://favorite-profile") {
                Log.d("FCM", "Ignoring non-notifying action target=$actionTarget")
                return
            }

            val payload = buildPushPayload(data)
            val payloadJson = payload.toString()
            Log.d(
                "FCM",
                "Forwarding push payload to React event=${payload.optString("event")} action=${payload.optString("action")}",
            )
            MainActivity.enqueuePushNotification(payloadJson)
            NotificationPoster.postNotification(this, payload)
        } catch (e: Exception) {
            Log.e("FCM", "Failed to parse message data", e)
        }
    }

    private fun isCampaignPayload(data: Map<String, String>): Boolean {
        if (data.containsKey("_ab") || data.containsKey("af-uinstall-tracking")) {
            return true
        }
        val campaignKeys = listOf("campaignId", "pinpoint.campaign.campaign_id")
        return campaignKeys.any { key ->
            val value = data[key]
            value != null && value != "_DIRECT"
        }
    }

    private fun handleClearAction(action: String) {
        val conversationId = NotificationPoster.parseConversationAndSenderFromAction(action).first
            ?: extractQueryParam(action, "conversationId")
        if (!conversationId.isNullOrBlank()) {
            Log.d("FCM", "Clearing notification for conversationId=$conversationId")
            NotificationPoster.cancelChatNotification(this, conversationId)
            return
        }
        val profileIdsRaw = extractQueryParam(action, "profileIds")
        if (!profileIdsRaw.isNullOrBlank()) {
            val senderIds = profileIdsRaw.split(',').map { it.trim() }.filter { it.isNotEmpty() }.toSet()
            if (senderIds.isNotEmpty()) {
                Log.d("FCM", "Clearing notifications for senderIds=$senderIds")
                NotificationPoster.cancelNotificationsForSenders(this, senderIds)
            }
        }
    }

    private fun extractQueryParam(action: String, name: String): String? {
        val queryPart = action.substringAfter('?', "")
        if (queryPart.isEmpty()) return null
        for (pair in queryPart.split('&')) {
            if (pair.substringBefore('=') == name) {
                val raw = pair.substringAfter('=', "")
                return NotificationPoster.normalizeNullableString(
                    runCatching { java.net.URLDecoder.decode(raw, "UTF-8") }.getOrDefault(raw),
                )
            }
        }
        return null
    }

    private fun buildPushPayload(data: Map<String, String>): JSONObject {
        val titleStr = data["title"] ?: data["senderDisplayName"]
        val senderName = NotificationPoster.normalizeSenderName(titleStr)

        val topBody = data["body"]
        val deeplinkAction = data["action"]
        val actionTarget = deeplinkAction?.substringBefore('?')?.trimEnd('/')?.lowercase()
        val rawChannel = data["channel"]

        var isTap = topBody == "TAP_NOTIFICATION_BODY" ||
            actionTarget == "grindr://taps-inbox" ||
            rawChannel == "id_grindr_notifications_channel_tap_v2"
        var messageText = if (isTap) "Tapped you" else "Sent you a message"
        var conversationId: String? = null
        var senderId: String? = NotificationPoster.normalizeNullableString(data["senderId"])
        var messageType: String? = null
        // Inline preview shown in the notification (e.g. the actual picture/gif),
        // not just a "Sent you a picture" placeholder. Deliberately not populated
        // for ExpiringImage — that's a view-once/self-destruct message type, so
        // it shouldn't linger visible in the notification shade.
        var previewImageUrl: String? = null

        when (topBody) {
            "TAP_NOTIFICATION_BODY" -> {
                isTap = true
                messageText = "Tapped you"
            }
            "CHAT_IMAGE_NOTIFICATION_BODY" -> messageText = "Sent you a picture"
            "CHAT_LOCATION_NOTIFICATION_BODY" -> messageText = "Sent you their location"
            "CHAT_GIF_NOTIFICATION_BODY" -> messageText = "Sent you a gif"
            "CHAT_AUDIO_NOTIFICATION_BODY" -> messageText = "Sent you a voice message"
            "CHAT_GAYMOJI_NOTIFICATION_BODY" -> messageText = "Sent you a gaymoji"
            "CHAT_EXPIRING_IMAGE_NOTIFICATION_BODY" -> messageText = "Sent you an expiring picture"
            "CHAT_VIDEO_NOTIFICATION_BODY" -> messageText = "Sent you a video"
            "CHAT_ALBUM_NOTIFICATION_BODY" -> messageText = "Shared an album with you"
            "CHAT_ALBUM_CONTENT_REACTION_NOTIFICATION_BODY" -> messageText = "Liked your album picture"
            else -> {
                if (topBody != null && topBody.startsWith("CHAT_")) {
                    messageText = "Sent you a message"
                } else if (!topBody.isNullOrBlank()) {
                    messageText = topBody
                }
            }
        }

        val messageJsonStr = data["message"]
        if (messageJsonStr != null) {
            // A malformed `message` blob shouldn't take down the whole payload
            // (and with it the notification's tap/deeplink info) — degrade to
            // the action/senderId-derived fields below instead.
            try {
                val json = JSONObject(messageJsonStr)
                if (json.has("conversationId")) {
                    conversationId = NotificationPoster.normalizeNullableString(json.optString("conversationId"))
                }

                val type = json.optString("type")
                if (type.isNotEmpty()) {
                    messageType = type
                    messageText = when (type) {
                        "Text" -> extractTextMessage(json, messageText)
                        "Image" -> "Sent you a picture"
                        "Giphy" -> "Sent you a gif"
                        "Location" -> "Sent you their location"
                        "Audio" -> "Sent you a voice message"
                        "Gaymoji" -> "Sent you a gaymoji"
                        "ExpiringImage" -> "Sent you an expiring picture"
                        "Album" -> "Shared an album with you"
                        "AlbumContentReaction" -> "Liked your album picture"
                        "Video" -> "Sent you a video"
                        else -> messageText
                    }
                    previewImageUrl = NotificationPoster.extractMessagePreviewImageUrl(json.optJSONObject("body"), type)
                }
            } catch (e: Exception) {
                Log.e("FCM", "Failed to parse message payload, continuing without it", e)
            }
        }

        val actionValues = NotificationPoster.parseConversationAndSenderFromAction(deeplinkAction)
        if (conversationId.isNullOrBlank()) {
            conversationId = actionValues.first
        }
        if (senderId.isNullOrBlank()) {
            senderId = actionValues.second
        }

        messageText = messageText.trim().ifBlank { "Sent you a message" }

        val action = if (isTap) "taps" else conversationId?.let { "chat:$it" }

        return JSONObject().apply {
            put("event", "received")
            put("source", "fcm")
            put("receivedAt", System.currentTimeMillis())
            put("senderName", senderName)
            put("bodyText", messageText)
            put("isTap", isTap)
            put("action", action ?: JSONObject.NULL)
            put("conversationId", conversationId ?: JSONObject.NULL)
            put("senderId", senderId ?: JSONObject.NULL)
            put("messageType", messageType ?: JSONObject.NULL)
            put("previewImageUrl", previewImageUrl ?: JSONObject.NULL)
            put("rawData", JSONObject(data))
        }
    }

    private fun extractTextMessage(messageJson: JSONObject, fallbackText: String): String {
        val body = messageJson.optJSONObject("body")
        val directText = body?.optString("text")?.trim().orEmpty()
        if (directText.isNotEmpty()) {
            return directText
        }

        val plainBody = messageJson.optString("body").trim()
        if (plainBody.isNotEmpty() && plainBody != "{}") {
            return plainBody
        }

        return fallbackText
    }

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Log.d("FCM", "Refreshed token (len=${token.length}), dispatching to webview")
        MainActivity.onFcmTokenRefreshed(token)
    }
}
