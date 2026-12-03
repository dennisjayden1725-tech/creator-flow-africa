export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      payout_requests: {
        Row: {
          amount_zar: number
          created_at: string
          creator_id: string
          id: string
          status: string
        }
        Insert: {
          amount_zar: number
          created_at?: string
          creator_id: string
          id?: string
          status?: string
        }
        Update: {
          amount_zar?: number
          created_at?: string
          creator_id?: string
          id?: string
          status?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          account_number: string | null
          bank_holder: string | null
          bank_name: string | null
          branch_code: string | null
          created_at: string
          id: string
          username: string
        }
        Insert: {
          account_number?: string | null
          bank_holder?: string | null
          bank_name?: string | null
          branch_code?: string | null
          created_at?: string
          id: string
          username: string
        }
        Update: {
          account_number?: string | null
          bank_holder?: string | null
          bank_name?: string | null
          branch_code?: string | null
          created_at?: string
          id?: string
          username?: string
        }
        Relationships: []
      }
      video_view_events: {
        Row: {
          ad_impressions: number
          created_at: string
          id: string
          monetized_view: boolean
          video_id: string
          viewer_id: string | null
          viewer_key: string
          watch_seconds: number
        }
        Insert: {
          ad_impressions?: number
          created_at?: string
          id?: string
          monetized_view?: boolean
          video_id: string
          viewer_id?: string | null
          viewer_key: string
          watch_seconds?: number
        }
        Update: {
          ad_impressions?: number
          created_at?: string
          id?: string
          monetized_view?: boolean
          video_id?: string
          viewer_id?: string | null
          viewer_key?: string
          watch_seconds?: number
        }
        Relationships: [
          {
            foreignKeyName: "video_view_events_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      video_watch_sessions: {
        Row: {
          consumed_at: string | null
          id: string
          started_at: string
          video_id: string
          viewer_id: string | null
          viewer_key: string
        }
        Insert: {
          consumed_at?: string | null
          id?: string
          started_at?: string
          video_id: string
          viewer_id?: string | null
          viewer_key: string
        }
        Update: {
          consumed_at?: string | null
          id?: string
          started_at?: string
          video_id?: string
          viewer_id?: string | null
          viewer_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_watch_sessions_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      videos: {
        Row: {
          cover_key: string | null
          created_at: string
          creator_id: string | null
          creator_username: string
          duration_seconds: number
          file_size_bytes: number
          id: string
          like_count: number
          monetized_views_count: number
          playback_url: string | null
          status: string
          tier: string
          title: string
          view_count: number
        }
        Insert: {
          cover_key?: string | null
          created_at?: string
          creator_id?: string | null
          creator_username: string
          duration_seconds?: number
          file_size_bytes?: number
          id?: string
          like_count?: number
          monetized_views_count?: number
          playback_url?: string | null
          status?: string
          tier?: string
          title: string
          view_count?: number
        }
        Update: {
          cover_key?: string | null
          created_at?: string
          creator_id?: string | null
          creator_username?: string
          duration_seconds?: number
          file_size_bytes?: number
          id?: string
          like_count?: number
          monetized_views_count?: number
          playback_url?: string | null
          status?: string
          tier?: string
          title?: string
          view_count?: number
        }
        Relationships: []
      }
      video_likes: {
        Row: {
          created_at: string
          id: string
          user_id: string
          video_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          user_id?: string
          video_id: string
        }
        Update: {
          created_at?: string
          id?: string
          user_id?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_likes_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      views_log: {
        Row: {
          ad_impressions: number
          created_at: string
          id: string
          monetized_view: boolean
          video_id: string
          viewer_id: string
          watch_seconds: number
        }
        Insert: {
          ad_impressions?: number
          created_at?: string
          id?: string
          monetized_view?: boolean
          video_id: string
          viewer_id: string
          watch_seconds?: number
        }
        Update: {
          ad_impressions?: number
          created_at?: string
          id?: string
          monetized_view?: boolean
          video_id?: string
          viewer_id?: string
          watch_seconds?: number
        }
        Relationships: [
          {
            foreignKeyName: "views_log_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      finish_video_watch_session: {
        Args: { p_watch_seconds: number; p_watch_session_id: string }
        Returns: string
      }
      start_video_watch_session: {
        Args: { p_video_id: string; p_viewer_key: string }
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
