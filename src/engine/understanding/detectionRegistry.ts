export type DetectionSource =
  | 'vector_pdf'
  | 'yolo_onnx'
  | 'yolo_onnx_tiled'
  | 'cad_symbol_cv'
  | 'cubicasa'
  | 'opencv_gap'
  | 'opencv_glazing';

export type ArchitecturalDetectionKind =
  | 'door'
  | 'sliding_door'
  | 'window'
  | 'sliding_window'
  | 'open_passage'
  | 'staircase'
  | 'column'
  | 'lift'
  | 'railing'
  | 'furniture';

export interface DetectionCandidate {
  id: string;
  kind: ArchitecturalDetectionKind;
  bbox: [number, number, number, number]; // [x0, y0, x1, y1] in normalized image px
  center: [number, number];
  rawConfidence: number;
  source: DetectionSource;
  rawClass?: string;
  hasTrackEvidence?: boolean;
  wallAligned?: boolean;
}

export interface ConflictRecord {
  otherSource: DetectionSource;
  otherKind: ArchitecturalDetectionKind;
  otherConfidence: number;
  resolution: string;
}

export interface FusedDetection {
  id: string;
  kind: ArchitecturalDetectionKind;
  bbox: [number, number, number, number];
  center: [number, number];
  calibratedConfidence: number;
  sources: DetectionSource[];
  conflicts: ConflictRecord[];
  uncertain: boolean;
  hostWallId?: string;
  adjacentRoomIds?: string[];
  reason: string;
}

export interface FusionAuditEntry {
  candidateId: string;
  source: DetectionSource;
  kind: ArchitecturalDetectionKind;
  action: 'accepted' | 'merged' | 'reconciled' | 'rejected';
  targetId?: string;
  reason: string;
}
