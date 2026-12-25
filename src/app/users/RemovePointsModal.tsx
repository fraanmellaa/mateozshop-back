"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

interface RemovePointsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (points: number) => void | Promise<void>;
  username: string;
  currentPoints: number;
}

export default function RemovePointsModal({
  isOpen,
  onClose,
  onConfirm,
  username,
  currentPoints,
}: RemovePointsModalProps) {
  const [points, setPoints] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidAmount || isLoading) return;
    if (!window.confirm(`¿Quitar ${pointsToRemove} puntos a ${username}?`)) return;

    setIsLoading(true);
    try {
      await onConfirm(pointsToRemove);
      setPoints("");
      onClose();
    } catch (error) {
      // El aviso lo muestra PageBody; el modal sigue abierto para reintentar.
      console.error("Error removing points:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    if (isLoading) return;
    setPoints("");
    onClose();
  };

  const maxPoints = currentPoints;
  const pointsToRemove = Number(points);
  const isValidAmount =
    Number.isInteger(pointsToRemove) && pointsToRemove > 0 && pointsToRemove <= maxPoints;

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Quitar puntos</DialogTitle>
          <DialogDescription>
            Puntos que se le quitan a <strong>{username}</strong>
            <br />
            <span className="text-sm text-muted-foreground">
              Puntos actuales: {currentPoints}
            </span>
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="points" className="text-right">
              Puntos
            </Label>
            <Input
              id="points"
              type="number"
              min="1"
              max={maxPoints}
              value={points}
              onChange={(e) => setPoints(e.target.value)}
              className="col-span-3"
              placeholder="Cantidad de puntos"
              step="1"
              required
            />
          </div>

          {points && !isValidAmount && (
            <div className="text-sm text-red-500">
              {pointsToRemove > maxPoints
                ? `No se pueden quitar más de ${maxPoints} puntos`
                : "Escribe un número entero mayor que 0"}
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={handleClose}>
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={isLoading || !isValidAmount}
              variant="destructive"
            >
              {isLoading ? "Quitando..." : "Confirmar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
